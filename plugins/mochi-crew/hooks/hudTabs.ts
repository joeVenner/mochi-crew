import type { Bug, CrewStats, SceneSetting, TouchedFile, TreeFocus, TurnSample, Worker } from '../types'
import { ACHIEVEMENTS } from './achievements'
import type { HudCell, ResultKind } from './charts'
import { RESULT_MARKS, newest, percentLine, pips, resultKind, resultStrip, sparkline } from './charts'
import { MAX_VISIBLE_WORKERS } from './crew'
import { levelOf } from './game'
import { BAR_GLYPH, GUTTER, barCells, barWidthFor, column, comboBadge, crewSummary, gutter, vitalNote } from './hud'
import { safeText } from './fileTree'
import { fileName, workerNote } from './mascot'
import { contextPerTurn, costPerTurn } from './history'
import type { SessionTotals } from './journal'
import { formatSpan, formatUsd, isCacheUnreported, windowLabel } from './meter'
import type { MeterView } from './meterRows'
import { CONTEXT_ALERT_PERCENT, LIMIT_ALERT_PERCENT, costNoteFor, meterRows, modelNote } from './meterRows'
import { MISSIONS } from './missions'
import { ROLE_INFO, roleFor } from './roles'
import { SCENE_ROWS } from './sprite'
import type { SceneSize } from './sprite'
import { formatDuration } from './turn'
import { MIN_SCENE_WIDTH, sceneWidthFor } from './world'

/** One HUD line. In a short pane the lowest `rank` goes first. `workerId` colors its label like the kitten's hat. */
export type HudRow = { readonly key: string; readonly cells: readonly HudCell[]; readonly rank: number; readonly workerId?: string }

/** The rows that fit in `budget`, least important dropped first (the later of two equals), order kept. */
export const fitRows = (rows: readonly HudRow[], budget: number): readonly HudRow[] => {
  if (rows.length <= budget) return rows
  const kept = new Set(
    rows.map((row, index) => ({ index, rank: row.rank }))
      .sort((a, b) => b.rank - a.rank || a.index - b.index)
      .slice(0, Math.max(0, budget))
      .map(({ index }) => index),
  )
  return rows.filter((_, index) => kept.has(index))
}

/** Lines a row of controls wraps to: each `key: label` with `gap` cells between, in `columns`. */
export const wrappedRows = (labels: readonly string[], columns: number, gap: number): number => {
  let rows = labels.length === 0 ? 0 : 1
  let used = 0
  for (const label of labels) {
    const needed = used === 0 ? label.length : used + gap + label.length
    if (needed > columns && used > 0) {
      rows += 1
      used = label.length
    } else {
      used = needed
    }
  }
  return rows
}

/** Rows a tab wants before the full scene may take its extra ones. */
const COMFORTABLE_ROWS = 8
/** Fewer rows than this and the scene gives way to the figures. */
const MIN_BODY_ROWS = 3

/** How the pane is split: which scene to draw, if any, and the rows left for the tab. */
export type PanePlan = { readonly scene: SceneSize | null; readonly bodyBudget: number }

/**
 * Splits a pane of `paneRows` between the scene, `chromeRows` of status, tabs and controls, and the
 * tab. The same for every tab, so switching never makes the scene jump.
 */
export const planPane = (paneRows: number, chromeRows: number, setting: SceneSetting, canDrawScene: boolean): PanePlan => {
  const left = paneRows - chromeRows
  const sizes: readonly SceneSize[] = !canDrawScene || setting === 'off' ? [] : setting === 'small' ? ['mini'] : ['full', 'mini']
  const scene = sizes.find(size => left - SCENE_ROWS[size] >= (size === 'full' ? COMFORTABLE_ROWS : MIN_BODY_ROWS)) ?? null
  return { scene, bodyBudget: Math.max(1, left - (scene === null ? 0 : SCENE_ROWS[scene])) }
}

/** Cells between the scene and the figures beside it. */
export const BESIDE_GAP = 2
/** Narrower than this, the tabs and gauges no longer read well next to the scene. */
export const MIN_BESIDE_HUD_COLUMNS = 46
/** An inline pane pushes the conversation up, so it stops here however many rows it is offered. */
const MAX_BESIDE_ROWS = 16

export type BesidePlan = PanePlan & { readonly sceneColumns: number; readonly hudColumns: number }

/**
 * An inline pane, above the prompt, is wide and short: the small scene stands left of the figures
 * instead of taking their rows. Null when it is too narrow or short for that, or no scene is drawn.
 */
export const planBeside = (columns: number, paneRows: number, chromeRows: number, setting: SceneSetting): BesidePlan | null => {
  const room = columns - BESIDE_GAP - MIN_BESIDE_HUD_COLUMNS
  if (setting === 'off' || room < MIN_SCENE_WIDTH || paneRows < SCENE_ROWS.mini) return null
  const sceneColumns = sceneWidthFor(room)
  return {
    scene: 'mini',
    bodyBudget: Math.max(1, Math.min(paneRows, MAX_BESIDE_ROWS) - chromeRows),
    sceneColumns,
    hudColumns: columns - BESIDE_GAP - sceneColumns,
  }
}

/** A gauge's bar in a pane `columns` wide, leaving room for the longest note (`620k/1M`). */
const gaugeWidth = (columns: number): number => barWidthFor(columns - 1)

const label = (name: string): HudCell => ({ text: gutter(name), tone: 'label' })

const gauge = (name: string, value: number, fraction: number, width: number, note: HudCell | null): readonly HudCell[] => {
  const { filled, empty } = barCells(fraction, width)
  return [
    label(name),
    { text: `${column(String(value), 3)}  `, tone: 'strong' },
    ...(filled > 0 ? [{ text: BAR_GLYPH.repeat(filled), tone: 'accent' as const }] : []),
    ...(empty > 0 ? [{ text: BAR_GLYPH.repeat(empty), tone: 'track' as const }] : []),
    ...(note === null ? [] : [note]),
  ]
}

/** A meter row by its key, ranked for this tab; none while the meter has nothing to say. */
const meterRow = (view: MeterView, columns: number, key: string, rank: number, barWidth = gaugeWidth(columns)): readonly HudRow[] =>
  meterRows(view, barWidth).filter(row => row.key === key).map(row => ({ ...row, rank }))

/** Everything the Now tab draws from. */
export type NowView = {
  readonly bug: Bug | null
  readonly crew: readonly Worker[]
  readonly meter: MeterView
  /** The file in hand or last touched, as one line. */
  readonly filesLine: string | null
  readonly isFileLive: boolean
  readonly missionLine: string
  readonly missionCount: string
  readonly journalLine: string | null
}

const crewRows = (crew: readonly Worker[]): readonly HudRow[] => [
  ...crew.slice(0, MAX_VISIBLE_WORKERS).map((worker): HudRow => {
    const role = ROLE_INFO[roleFor(worker.type)]
    return {
      key: worker.id,
      rank: 8,
      workerId: worker.id,
      cells: [{ text: gutter(role.tag), tone: 'value' }, { text: role.title, tone: 'value' }, { text: ` · ${workerNote(worker)}`, tone: 'dim' }],
    }
  }),
  ...(crew.length > MAX_VISIBLE_WORKERS
    ? [{ key: 'crew-more', rank: 7, cells: [{ text: `${gutter('')}+${crew.length - MAX_VISIBLE_WORKERS} more on the crew`, tone: 'dim' as const }] }]
    : []),
]

const coreRows = (view: NowView, columns: number, crew: readonly HudRow[]): readonly HudRow[] => [
  ...(view.bug === null ? [] : [{ key: 'bug', rank: 9, cells: [label('bug'), { text: `${view.bug.command} failed`, tone: 'alert' as const }] }]),
  ...crew,
  ...meterRow(view.meter, columns, 'meter-context', 7),
  ...(view.filesLine === null ? [] : [{ key: 'files', rank: 6, cells: [label('files'), { text: view.filesLine, tone: view.isFileLive ? 'accent' as const : 'value' as const }] }]),
  { key: 'next', rank: 5, cells: [label('goal'), { text: view.missionLine, tone: 'value' }, { text: `  ${view.missionCount} done`, tone: 'dim' }] },
  ...(view.journalLine === null ? [] : [{ key: 'log', rank: 4, cells: [label('so far'), { text: view.journalLine, tone: 'dim' as const }] }]),
]

/** The whole crew in one line; none while nobody is on stage. */
const foldedCrew = (crew: readonly Worker[]): readonly HudRow[] => {
  const summary = crewSummary(crew)
  return summary === null ? [] : [{ key: 'crew', rank: 8, cells: [label('crew'), { text: summary, tone: 'value' }] }]
}

/** The Now tab: what is happening and what needs you. A crew that doesn't fit folds into one line. */
export const nowRows = (view: NowView, columns: number, budget: number): readonly HudRow[] => {
  const full = coreRows(view, columns, crewRows(view.crew))
  return fitRows(full.length <= budget ? full : coreRows(view, columns, foldedCrew(view.crew)), budget)
}

/** Every plan window as a gauge of its own, all lined up under the context's. */
const limitRows = ({ measure }: MeterView, barWidth: number): readonly HudRow[] =>
  (measure?.limits ?? []).map(({ kind, percentUsed }) => {
    const isHigh = percentUsed >= LIMIT_ALERT_PERCENT
    const { filled, empty } = barCells(percentUsed / 100, barWidth)
    return {
      key: `limit-${kind}`,
      rank: 6,
      cells: [
        label(windowLabel(kind)),
        { text: `${column(String(Math.round(percentUsed)), 3)}% `, tone: isHigh ? 'alert' : 'strong' },
        ...(filled > 0 ? [{ text: BAR_GLYPH.repeat(filled), tone: isHigh ? 'alert' as const : 'accent' as const }] : []),
        ...(empty > 0 ? [{ text: BAR_GLYPH.repeat(empty), tone: 'track' as const }] : []),
      ],
    }
  })

/** Everything the Stats tab draws from. */
export type StatsView = {
  readonly meter: MeterView
  /** The latest finished turns, oldest first. */
  readonly history: readonly TurnSample[]
  /** Figures since the conversation began: the history keeps only the latest turns. */
  readonly totals: SessionTotals
  /** Clock ms, for the time left in each plan window. */
  readonly now: number
}

/** A chart of fewer points than this reads as a glitch, not a trend. */
const MIN_CHART_POINTS = 5
/** Room right of a chart for its longest usual note: `  avg 2m 15s · max 6m 40s`. */
const CHART_NOTE = 25
/** Room right of a stats gauge for its longest usual note: `  124k/200k · +6% a turn`. */
const GAUGE_NOTE = 25
const MIN_CHART_WIDTH = 8
const SEPARATOR = ' · '

const chartWidth = (columns: number): number => Math.max(MIN_CHART_WIDTH, columns - 2 - GUTTER - CHART_NOTE)
const statsGaugeWidth = (columns: number): number => Math.min(gaugeWidth(columns), Math.max(MIN_CHART_WIDTH, columns - 2 - GUTTER - 5 - GAUGE_NOTE))

const lengthOf = (cells: readonly HudCell[]): number => cells.reduce((sum, cell) => sum + cell.text.length, 0)

/** `cells` with the notes that still fit in the pane behind them, first ones first: a note shows whole or not at all. */
const withNotes = (cells: readonly HudCell[], notes: readonly string[], columns: number, lead = '  '): readonly HudCell[] => {
  const room = columns - 2 - lengthOf(cells)
  const text = notes.reduce((line, note) => {
    const longer = `${line}${line === '' ? lead : SEPARATOR}${note}`
    return longer.length <= room ? longer : line
  }, '')
  return text === '' ? cells : [...cells, { text, tone: 'dim' }]
}

/** How close the session is to each of its limits, with what that means for the next turns. */
const figureRows = ({ meter, history, now }: StatsView, columns: number): readonly HudRow[] => {
  const width = statsGaugeWidth(columns)
  const growth = Math.round(contextPerTurn(history) ?? 0)
  const context = meterRow(meter, columns, 'meter-context', 10, width)
    .map(row => ({ ...row, cells: withNotes(row.cells, growth > 0 ? [`+${growth}% a turn`] : [], columns, SEPARATOR) }))
  const windows = meter.measure?.limits ?? []
  const limits = limitRows(meter, width).map((row, index) => {
    const { percentUsed = 0, resetsAt } = windows[index] ?? {}
    const notes = resetsAt === undefined || resetsAt <= now ? [] : [`resets in ${formatSpan(resetsAt - now)}`]
    // In a short pane the fullest window stays longest.
    return { ...row, rank: 9 + Math.min(100, percentUsed) / 200, cells: withNotes(row.cells, notes, columns) }
  })
  const perTurn = costPerTurn(history)
  const cost = costRow(meter).map(row => ({
    ...row, rank: 8, cells: withNotes(row.cells, perTurn === null ? [] : [`${formatUsd(perTurn)} a turn`], columns, SEPARATOR),
  }))
  // Reused input is good to know; a cache that is never reported costs you on every turn.
  return [...context, ...limits, ...cost, ...meterRow(meter, columns, 'meter-cache', isCacheUnreported(meter.cache) ? 9 : 5)]
}

const RESULT_ORDER: readonly ResultKind[] = ['shipped', 'answer', 'stopped', 'failed']

/** One column per turn on every row, so reading down a column tells one turn's story. */
const turnRows = (shown: readonly TurnSample[], width: number, columns: number): readonly HudRow[] => {
  if (shown.length === 0) return []
  const durations = shown.map(sample => sample.durationMs)
  const contexts = shown.map(sample => sample.contextPercent)
  const known = contexts.filter(percent => percent !== undefined)
  const edits = shown.reduce((sum, sample) => sum + sample.edits, 0)
  const results = shown.map(({ outcome, edits: count }) => ({ outcome, hasShipped: count > 0 }))
  const kinds = results.map(resultKind)
  const countOf = (kind: ResultKind): number => kinds.filter(other => other === kind).length
  const chart = (name: string, bars: readonly HudCell[], notes: readonly string[]): readonly HudCell[] =>
    shown.length < MIN_CHART_POINTS ? withNotes([label(name)], notes, columns, '') : withNotes([label(name), ...bars], notes, columns)
  const legend = [
    label(''),
    ...RESULT_ORDER.filter(kind => countOf(kind) > 0).flatMap((kind): readonly HudCell[] => [RESULT_MARKS[kind], { text: ` ${kind}  `, tone: 'dim' }]),
  ]
  const average = durations.reduce((sum, ms) => sum + ms, 0) / durations.length
  return [
    ...(known.length === 0 ? [] : [{
      key: 'turn-context',
      rank: 4,
      cells: chart('context', percentLine(contexts, width, CONTEXT_ALERT_PERCENT), [`peak ${Math.round(Math.max(...known))}%`]),
    }]),
    { key: 'turn-time', rank: 6, cells: chart('time', sparkline(durations, width), [`avg ${formatDuration(average)}`, `max ${formatDuration(Math.max(...durations))}`]) },
    { key: 'turn-edits', rank: 3, cells: chart('edits', sparkline(shown.map(sample => sample.edits), width), [`${edits} total`]) },
    {
      key: 'turn-result',
      rank: 7,
      cells: withNotes([label('result'), ...resultStrip(results, width)], [
        `${countOf('shipped')} shipped`,
        ...(countOf('failed') === 0 ? [] : [`${countOf('failed')} failed`]),
        ...(countOf('stopped') === 0 ? [] : [`${countOf('stopped')} stopped`]),
      ], columns),
    },
    ...(lengthOf(legend) > columns ? [] : [{ key: 'turn-legend', rank: 2, cells: legend }]),
  ]
}

const sessionRows = ({ turns, workingMs, commands, failedCommands, greenRuns }: SessionTotals, columns: number): readonly HudRow[] => {
  const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`
  const notes = [
    ...(turns === 0 ? [] : [`${counted(turns, 'turn')} in ${formatSpan(workingMs)}`]),
    ...(commands === 0 ? [] : [`${counted(commands, 'command')}${failedCommands === 0 ? '' : `, ${failedCommands} failed`}`]),
    ...(greenRuns === 0 ? [] : [`${greenRuns} test ${greenRuns === 1 ? 'pass' : 'passes'}`]),
  ]
  return notes.length === 0 ? [] : [{ key: 'session', rank: 1, cells: withNotes([{ text: 'SESSION', tone: 'strong' }], notes, columns) }]
}

const blank = (key: string): HudRow => ({ key, rank: 0, cells: [{ text: ' ', tone: 'dim' }] })

const heading = (key: string, title: string, note: string, columns: number): HudRow =>
  ({ key: `head-${key}`, rank: 0, cells: withNotes([{ text: title, tone: 'strong' }], note === '' ? [] : [note], columns) })

/**
 * The Stats tab: how close the limits are, how the latest turns went, and the session's totals.
 * A pane too short for that loses the air, then the totals and legend, then the headings; after
 * that the least important row goes first.
 */
export const statsRows = (view: StatsView, columns: number, budget: number): readonly HudRow[] => {
  const width = chartWidth(columns)
  const shown = newest(view.history, width)
  const figures = figureRows(view, columns)
  const turns = turnRows(shown, width, columns)
  const session = sessionRows(view.totals, columns)
  if (figures.length + turns.length + session.length === 0) {
    return [{ key: 'stats-empty', rank: 9, cells: [{ text: 'Charts start after Claude’s first reply.', tone: 'dim' }] }]
  }
  const headed = (title: HudRow, rows: readonly HudRow[]): readonly HudRow[] => (rows.length === 0 ? [] : [title, ...rows])
  const limitGroup = headed(heading('limits', 'LIMITS', modelNote(view.meter) ?? '', columns), figures)
  const turnTitle = heading('turns', shown.length === 1 ? 'LAST TURN' : `LAST ${shown.length} TURNS`, shown.length < MIN_CHART_POINTS ? '' : 'old → new', columns)
  const groups = [limitGroup, headed(turnTitle, turns), session].filter(group => group.length > 0)
  const layouts = [
    groups.flatMap((group, index) => (index === 0 ? group : [blank(`gap-${index}`), ...group])),
    groups.flat(),
    [...limitGroup, ...headed(turnTitle, turns.filter(row => row.key !== 'turn-legend'))],
  ]
  // Without headings the turns' context row would read as a second copy of the gauge.
  return layouts.find(rows => rows.length > 0 && rows.length <= budget)
    ?? fitRows([...figures, ...turns.filter(row => row.key !== 'turn-context' && row.key !== 'turn-legend')], budget)
}

/** Everything the Mochi tab draws from. */
export type MochiView = {
  readonly stats: CrewStats
  readonly mood: number
  readonly energy: number
  readonly badges: number
  readonly missionsDone: number
}

/** The Mochi tab: level, wellbeing, streak, badges and missions. */
export const mochiRows = ({ stats, mood, energy, badges, missionsDone }: MochiView, columns: number, budget: number): readonly HudRow[] => {
  const width = gaugeWidth(columns)
  const { level, intoLevel, needed } = levelOf(stats.xp)
  const vital = (name: string, value: number): HudRow => {
    const note = vitalNote(value)
    return { key: name, rank: 8, cells: gauge(name, value, value / 100, width, note === '' ? null : { text: `  ${note}`, tone: 'alert' }) }
  }
  return fitRows([
    { key: 'level', rank: 9, cells: gauge('level', level, intoLevel / needed, width, { text: `  ${intoLevel}/${needed}`, tone: 'dim' }) },
    vital('mood', mood),
    vital('energy', energy),
    { key: 'streak', rank: 5, cells: [label('streak'), { text: column(comboBadge(stats.combo) || '–', 3), tone: stats.combo > 1 ? 'accent' : 'dim' }, { text: `  ${stats.edits} edits all-time`, tone: 'dim' }] },
    { key: 'badges', rank: 6, cells: [label('badges'), ...pips(badges, ACHIEVEMENTS.length), { text: `  ${badges}/${ACHIEVEMENTS.length}`, tone: 'dim' }] },
    { key: 'goals', rank: 4, cells: [label('goals'), ...pips(missionsDone, MISSIONS.length), { text: `  ${missionsDone}/${MISSIONS.length} this session`, tone: 'dim' }] },
  ], budget)
}

/** A file changed this session, as the overview lists it. */
export type ChangedFile = { readonly name: string; readonly folder: string; readonly isLive: boolean }

/** The session's changed files for the overview, newest first, each once; the one being edited now is live. */
export const changedFiles = (touched: readonly TouchedFile[], focus: TreeFocus | null): readonly ChangedFile[] => {
  const seen = new Set<string>()
  return [...touched].reverse().flatMap(({ path, worktree }): readonly ChangedFile[] => {
    const id = `${worktree ?? ''}|${path}`
    if (seen.has(id)) return []
    seen.add(id)
    const name = fileName(path)
    return [{
      name: safeText(name),
      folder: safeText([path.slice(0, Math.max(0, path.length - name.length - 1)), ...(worktree === undefined ? [] : [`in ${fileName(worktree)}`])].filter(part => part !== '').join(' · ')),
      isLive: focus !== null && focus.kind === 'edit' && focus.path === path && focus.worktree === worktree,
    }]
  })
}

/** Files the overview names; the rest are counted. */
const MAX_LISTED_FILES = 5

/** Everything the Now tab draws from in a pane with room to spare. */
export type OverviewView = {
  readonly now: NowView
  /** Changed files, newest first. */
  readonly files: readonly ChangedFile[]
  readonly mochi: MochiView
  /** How to reach the keys, or null while the pane already has them. */
  readonly help: string | null
}

const fileRows = (files: readonly ChangedFile[]): readonly HudRow[] => [
  ...files.slice(0, MAX_LISTED_FILES).map(({ name, folder, isLive }, index): HudRow => ({
    key: `file-${index}`,
    rank: 5,
    cells: [label(index === 0 ? 'changed' : ''), { text: name, tone: isLive ? 'accent' : 'value' }, { text: folder === '' ? '' : `  ${folder}`, tone: 'dim' }],
  })),
  ...(files.length > MAX_LISTED_FILES ? [{ key: 'file-more', rank: 5, cells: [label(''), { text: `and ${files.length - MAX_LISTED_FILES} more`, tone: 'dim' as const }] }] : []),
]

/** Mochi in one line, and a second one only when it needs you. */
const mochiSummary = ({ stats, mood, energy }: MochiView, columns: number): readonly HudRow[] => {
  const { level, intoLevel, needed } = levelOf(stats.xp)
  const low = [...(vitalNote(mood) === '' ? [] : ['mood']), ...(vitalNote(energy) === '' ? [] : ['energy'])]
  return [
    { key: 'level', rank: 3, cells: gauge('level', level, intoLevel / needed, gaugeWidth(columns), { text: `  ${intoLevel}/${needed}`, tone: 'dim' }) },
    ...(low.length === 0 ? [] : [{ key: 'care', rank: 3, cells: [label(''), { text: `Mochi is low on ${low.join(' and ')}: 4 to pet and feed`, tone: 'dim' as const }] }]),
  ]
}

const costRow = (meter: MeterView): readonly HudRow[] => {
  const note = costNoteFor(meter)
  return note === '' ? [] : [{ key: 'meter-cost', rank: 6, cells: [label('cost'), { text: note, tone: 'strong' }] }]
}

/**
 * The Now tab in a tall pane: a few short groups with air between them, in one style of bar. The
 * charts stay in the Stats tab. Each group shows whole or not at all, and gives way from the last
 * one up, so what shows never swaps around as figures arrive.
 */
export const overviewRows = ({ now, files, mochi, help }: OverviewView, columns: number, budget: number): readonly HudRow[] => {
  const isSession = (row: HudRow): boolean => row.key === 'next' || row.key === 'log'
  // The list stands in for the one-line file row, except for a file in hand that it doesn't mark.
  const isLineCovered = !now.isFileLive || files.some(file => file.isLive)
  const listed = fileRows(files)
  const extras: readonly (readonly HudRow[])[] = [
    listed,
    mochiSummary(mochi, columns),
    help === null ? [] : [{ key: 'help', rank: 1, cells: [{ text: help, tone: 'dim' as const }] }],
  ].filter(group => group.length > 0)
  const layout = (extraCount: number, crew: readonly HudRow[]): readonly HudRow[] => {
    const shown = extras.slice(0, extraCount)
    const core = coreRows(shown.includes(listed) && isLineCovered ? { ...now, filesLine: null } : now, columns, crew)
    const figures = [...core.filter(row => !isSession(row)), ...limitRows(now.meter, gaugeWidth(columns)), ...costRow(now.meter)]
    return [figures, core.filter(isSession), ...shown]
      .filter(group => group.length > 0)
      .flatMap((group, index) => (index === 0 ? group : [blank(`gap-${index}`), ...group]))
  }
  const largest = (crew: readonly HudRow[]): readonly HudRow[] | undefined =>
    [...extras.keys(), extras.length].reverse().map(count => layout(count, crew)).find(rows => rows.length <= budget)
  // Without room for both the figures and the session, the short pane's own order decides.
  return largest(crewRows(now.crew)) ?? largest(foldedCrew(now.crew)) ?? nowRows(now, columns, budget)
}
