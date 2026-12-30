import type { Bug, TurnSample, Worker } from '../types'
import type { HudCell } from './charts'
import { MAX_VISIBLE_WORKERS } from './crew'
import { safeText } from './fileTree'
import { contextPerTurn, costPerTurn } from './history'
import { BAR_GLYPH, barCells, column, crewSummary } from './hud'
import { fitRows } from './hudTabs'
import type { HudRow } from './hudTabs'
import type { SessionTotals } from './journal'
import { workerNote } from './mascot'
import { formatSpan, formatTokens, formatUsd, isCacheUnreported } from './meter'
import type { MeterView } from './meterRows'
import { CONTEXT_ALERT_PERCENT, LIMIT_ALERT_PERCENT, costNoteFor, modelNote } from './meterRows'
import { ROLE_INFO, roleFor } from './roles'
import { formatDuration } from './turn'
import { namesIn } from './turnFiles'

/** Everything the Now tab draws from. */
export type NowView = {
  readonly bug: Bug | null
  readonly crew: readonly Worker[]
  readonly meter: MeterView
  readonly isWorking: boolean
  /** What Claude did for the message in hand, or for the last one; null before any. */
  readonly work: { readonly commands: number; readonly failedCommands: number; readonly files: readonly string[] } | null
  /** The file in hand, as one line. */
  readonly fileLine: string | null
  /** The latest finished turns, oldest first. */
  readonly history: readonly TurnSample[]
  readonly totals: SessionTotals
  /** What the slowest message asked, masked and short; '' when unknown. */
  readonly slowestPrompt: string
  /** How to reach the keys, or null while the pane already has them. */
  readonly help: string | null
  /** Clock ms, for the time left in each plan window. */
  readonly now: number
}

/** Cells of the label column: the longest is `Still failing`. */
const LABEL = 14
/** Room right of a gauge for its longest usual note: `  about 44 more messages · 119k/1M`. */
const GAUGE_NOTE = 35
const MIN_BAR = 6
/** In a pane narrower than this a reset time says more than a stub of a bar. */
const MIN_BAR_COLUMNS = 46
const MAX_BAR = 32
const SEPARATOR = ' · '
/** Under this the slowest message was not slow. */
const SLOW_FROM_MS = 60_000
const MIN_TURNS_TO_COMPARE = 3
/** Past this many messages to go, a count says nothing. */
const MAX_MESSAGES_AHEAD = 200
/** Below these nothing is close to running out. */
const PLENTY_BELOW_PERCENT = 70
/** Fewer messages to go than this is not plenty. */
const FEW_MESSAGES = 5
/** An inline pane pushes the conversation up, so it stays this short. */
const MAX_INLINE_ROWS = 7

const label = (name: string): HudCell => ({ text: name.slice(0, LABEL - 1).padEnd(LABEL), tone: 'label' })
const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`
const lengthOf = (cells: readonly HudCell[]): number => cells.reduce((sum, cell) => sum + cell.text.length, 0)

/** `cells` and the notes that still fit behind them, first ones first: a note shows whole or not at all. */
const withNotes = (cells: readonly HudCell[], notes: readonly string[], columns: number, lead = '  '): readonly HudCell[] => {
  const room = columns - 2 - lengthOf(cells)
  const text = notes.reduce((line, note) => {
    const longer = `${line}${line === '' ? lead : SEPARATOR}${note}`
    return longer.length <= room ? longer : line
  }, '')
  return text === '' ? cells : [...cells, { text, tone: 'dim' }]
}

const gauge = (name: string, percent: number | undefined, alertAt: number, notes: readonly string[], columns: number): readonly HudCell[] => {
  const width = columns < MIN_BAR_COLUMNS ? 0 : Math.max(MIN_BAR, Math.min(MAX_BAR, columns - 2 - LABEL - 5 - GAUGE_NOTE))
  const isHigh = percent !== undefined && percent >= alertAt
  const { filled, empty } = barCells((percent ?? 0) / 100, width)
  return withNotes([
    label(name),
    { text: percent === undefined ? '  –  ' : `${column(String(Math.round(percent)), 3)}% `, tone: isHigh ? 'alert' : 'strong' },
    ...(filled > 0 ? [{ text: BAR_GLYPH.repeat(filled), tone: isHigh ? 'alert' as const : 'accent' as const }] : []),
    ...(empty > 0 ? [{ text: BAR_GLYPH.repeat(empty), tone: 'track' as const }] : []),
  ], notes, columns)
}

const LIMIT_NAMES: Readonly<Record<string, string>> = { five_hour: '5-hour limit', seven_day: 'Weekly limit', spend_limit: 'Spend limit' }
const limitName = (kind: string): string => LIMIT_NAMES[kind] ?? safeText(kind.replace(/_/g, ' '))

const crewRows = (crew: readonly Worker[]): readonly HudRow[] => [
  ...crew.slice(0, MAX_VISIBLE_WORKERS).map((worker): HudRow => ({
    key: worker.id,
    rank: 8,
    workerId: worker.id,
    cells: [{ ...label(ROLE_INFO[roleFor(worker.type)].title), tone: 'value' }, { text: workerNote(worker), tone: 'dim' }],
  })),
  ...(crew.length > MAX_VISIBLE_WORKERS
    ? [{ key: 'crew-more', rank: 7, cells: [label(''), { text: `+${crew.length - MAX_VISIBLE_WORKERS} more on the crew`, tone: 'dim' as const }] }]
    : []),
]

/** The whole crew in one line; none while nobody is on stage. */
const foldedCrew = (crew: readonly Worker[]): readonly HudRow[] => {
  const summary = crewSummary(crew)
  return summary === null ? [] : [{ key: 'crew', rank: 8, cells: [label('Subagents'), { text: summary, tone: 'value' }] }]
}

/** What Claude is doing, or did for the last message. */
const workRows = ({ bug, work, isWorking, fileLine }: NowView, crew: readonly HudRow[], columns: number): readonly HudRow[] => {
  const did = work === null ? [] : [
    ...(work.commands === 0 ? [] : [`${counted(work.commands, 'command')}${work.failedCommands === 0 ? '' : `, ${work.failedCommands} failed`}`]),
    ...(work.files.length === 0 ? [] : [`${counted(work.files.length, 'file')} changed`]),
  ]
  const summary = did.length > 0 ? did.join(SEPARATOR) : work === null ? 'none yet' : isWorking ? 'no Bash commands or edits yet' : 'no Bash commands or edits'
  const names = work === null ? '' : namesIn(work.files, columns - 2 - LABEL)
  return [
    ...(bug === null ? [] : [{ key: 'bug', rank: 11, cells: [label('Still failing'), { text: bug.command, tone: 'alert' as const }] }]),
    ...crew,
    { key: 'work', rank: 7, cells: [label(isWorking ? 'So far' : 'Last message'), { text: summary, tone: 'value' }] },
    ...(names === '' ? [] : [{ key: 'changed', rank: 5, cells: [label('Changed'), { text: names, tone: 'value' as const }] }]),
    ...(fileLine === null ? [] : [{ key: 'file', rank: 6, cells: [label('Right now'), { text: fileLine, tone: 'accent' as const }] }]),
  ]
}

/** Messages that still fit before the chat is compacted, at the recent pace; null when that can't be told. */
const messagesAhead = ({ meter, history }: NowView): number | null => {
  const percent = meter.measure?.tokens === undefined ? undefined : meter.measure.percent
  const growth = contextPerTurn(history) ?? 0
  return percent === undefined || percent >= CONTEXT_ALERT_PERCENT || growth <= 0 ? null : Math.floor((CONTEXT_ALERT_PERCENT - percent) / growth)
}

/** How much is left: the chat's memory, each plan window, and money where it is billed by use. */
const roomRows = (view: NowView, columns: number): readonly HudRow[] => {
  const { meter, history, now } = view
  const { measure } = meter
  if (measure === null) return []
  const percent = measure.tokens === undefined ? undefined : measure.percent
  const ahead = messagesAhead(view)
  const memoryNotes = [
    ...(ahead === null || ahead > MAX_MESSAGES_AHEAD ? [] : [ahead === 0 ? 'nearly full after one more' : `about ${counted(ahead, 'more message')}`]),
    ...(measure.tokens === undefined || measure.window <= 0 ? [] : [`${formatTokens(measure.tokens)}/${formatTokens(measure.window)}`]),
  ]
  const cost = costNoteFor(meter)
  const perTurn = costPerTurn(history)
  return [
    { key: 'memory', rank: 10, cells: gauge('Chat memory', percent, CONTEXT_ALERT_PERCENT, memoryNotes, columns) },
    ...measure.limits.map(({ kind, percentUsed, resetsAt }): HudRow => ({
      key: `limit-${kind}`,
      // In a short pane the fullest window stays longest.
      rank: 9 + Math.min(100, percentUsed) / 200,
      cells: gauge(limitName(kind), percentUsed, LIMIT_ALERT_PERCENT, resetsAt === undefined || resetsAt <= now ? [] : [`resets in ${formatSpan(resetsAt - now)}`], columns),
    })),
    ...(cost === '' ? [] : [{
      key: 'cost', rank: 8, cells: withNotes([label('Cost'), { text: cost, tone: 'strong' }], perTurn === null ? [] : [`${formatUsd(perTurn)} a message`], columns, SEPARATOR),
    }]),
  ]
}

/** The conversation so far, and what took the longest. */
const sessionRows = ({ totals, history, slowestPrompt, meter }: NowView, columns: number): readonly HudRow[] => {
  const { turns, workingMs, commands, failedCommands } = totals
  const slowest = Math.max(0, ...history.map(sample => sample.durationMs))
  const model = modelNote(meter) ?? ''
  const notes = [
    ...(turns === 0 ? [] : [counted(turns, 'message'), `${formatSpan(workingMs)} of work`]),
    ...(commands === 0 ? [] : [`${counted(commands, 'command')}${failedCommands === 0 ? '' : `, ${failedCommands} failed`}`]),
  ]
  return [
    ...(notes.length === 0 ? [] : [{ key: 'session', rank: 3, cells: withNotes([label('This chat')], notes, columns, '') }]),
    ...(history.length < MIN_TURNS_TO_COMPARE || slowest < SLOW_FROM_MS ? [] : [{
      key: 'slowest', rank: 2, cells: withNotes([label('Slowest'), { text: formatDuration(slowest), tone: 'value' }], slowestPrompt === '' ? [] : [`“${slowestPrompt}”`], columns),
    }]),
    ...(model === '' ? [] : [{ key: 'model', rank: 1, cells: [label('Model'), { text: model, tone: 'dim' as const }] }]),
  ]
}

/** What to do about the figures above, or that there is nothing to do; null while neither is sure. */
const adviceOf = (view: NowView): HudCell | null => {
  const { meter, bug, now } = view
  const { measure } = meter
  if (measure === null) return null
  const percent = measure.tokens === undefined ? 0 : measure.percent ?? 0
  if (percent >= CONTEXT_ALERT_PERCENT) return { text: 'Chat memory is nearly full: /compact shortens it, /clear starts over', tone: 'alert' }
  const [tightest] = [...measure.limits].sort((a, b) => b.percentUsed - a.percentUsed)
  if (tightest !== undefined && tightest.percentUsed >= LIMIT_ALERT_PERCENT) {
    const wait = tightest.resetsAt === undefined || tightest.resetsAt <= now ? '' : `: resets in ${formatSpan(tightest.resetsAt - now)}`
    return { text: `${limitName(tightest.kind)} ${tightest.percentUsed >= 100 ? 'reached' : 'nearly used up'}${wait}`, tone: 'alert' }
  }
  if (isCacheUnreported(meter.cache)) return { text: 'No prompt cache reported: every message pays for the whole chat', tone: 'alert' }
  if (meter.isCold) return { text: 'After this break, the next message rereads the whole chat at full price', tone: 'accent' }
  const hasPlenty = (messagesAhead(view) ?? Infinity) >= FEW_MESSAGES && percent < PLENTY_BELOW_PERCENT && (tightest?.percentUsed ?? 0) < PLENTY_BELOW_PERCENT
  return bug === null && hasPlenty ? { text: 'All good: nothing is close to running out', tone: 'good' } : null
}

const blank = (key: string): HudRow => ({ key, rank: 0, cells: [{ text: ' ', tone: 'dim' }] })

/**
 * The Now tab: what Claude just did, how much is left, how the chat went, and what to do about it.
 * A pane too short for that loses the air, then a crew folds into one line, then the least
 * important row goes first. Above the prompt it is always short.
 */
export const nowRows = (view: NowView, columns: number, budget: number, isInline: boolean): readonly HudRow[] => {
  const advice = adviceOf(view)
  const groupsWith = (crew: readonly HudRow[]): readonly (readonly HudRow[])[] => [
    workRows(view, crew, columns),
    roomRows(view, columns),
    sessionRows(view, columns),
    advice === null ? [] : [{ key: 'advice', rank: advice.tone === 'good' ? 1 : 8, cells: [advice] }],
    view.help === null ? [] : [{ key: 'help', rank: 0, cells: [{ text: view.help, tone: 'dim' as const }] }],
  ].filter(group => group.length > 0)
  const full = groupsWith(crewRows(view.crew))
  const folded = groupsWith(foldedCrew(view.crew)).flat()
  if (isInline) return fitRows(folded, Math.min(budget, MAX_INLINE_ROWS))
  const spaced = full.flatMap((group, index) => (index === 0 ? group : [blank(`gap-${index}`), ...group]))
  return [spaced, full.flat()].find(rows => rows.length <= budget) ?? fitRows(folded, budget)
}
