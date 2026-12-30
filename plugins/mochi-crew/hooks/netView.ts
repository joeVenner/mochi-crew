import type { NetFilter } from '../types'
import type { HudCell, HudTone } from './charts'
import { safeText } from './fileTree'
import { gutter } from './hud'
import { formatTokens, shortModel } from './meter'
import type { NetCall, NetLog, NetText } from './netLog'
import { filterCalls, selectedCall } from './netLog'
import { textWidth, wrapText } from './textWidth'
import { maskCallText, maskHeader, printsSecret } from './netMask'

/** One drawn line of the tab; `callId` makes it a row that opens its call. */
export type NetRow = { readonly key: string; readonly cells: readonly HudCell[]; readonly callId?: number }

const STATUS = 5
const METHOD = 7
const SIZE = 6
const TIME = 7
const BAR = 14
/** Narrower than this, the time bars go and the names keep the room. */
const MIN_BAR_COLUMNS = 74
/** Narrower than this, sizes go too and methods shorten, so `local :8100` still fits. */
const MIN_SIZE_COLUMNS = 50
const MIN_WHERE = 12

const cut = (text: string, width: number): string => (textWidth(text) <= width ? text : width <= 1 ? '…' : `${wrapText(text, width - 1)[0] ?? ''}…`)
const cell = (text: string, width: number): string => {
  const kept = cut(text, width - 1)
  return kept + ' '.repeat(Math.max(0, width - textWidth(kept)))
}
const right = (text: string, width: number): string => cut(text, width - 1).padStart(width)

export const formatBytes = (bytes: number): string => {
  if (bytes < 1000) return `${bytes}B`
  return bytes < 1_000_000 ? `${(bytes / 1000).toFixed(bytes < 10_000 ? 1 : 0)}k` : `${(bytes / 1_000_000).toFixed(1)}M`
}

export const formatMs = (ms: number): string => {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}s`
}

/** The status as a row shows it: the code, how many for a loop, or a word when no code was seen. */
export const statusLabel = ({ statuses, outcome }: NetCall): string => {
  const [first] = statuses
  if (first === undefined) return outcome === 'running' ? '…' : outcome === 'ok' ? 'ok' : outcome === 'failed' ? 'fail' : '–'
  const worst = statuses.find(status => status === 0 || status >= 400) ?? first
  return worst === 0 ? 'none' : String(worst)
}

const toneOf = ({ outcome }: NetCall): HudTone => (outcome === 'failed' ? 'alert' : outcome === 'ok' ? 'good' : outcome === 'running' ? 'accent' : 'dim')

/** A call only seen from outside: its first and last sighting say roughly how long it took. */
const isSeen = ({ method }: NetCall): boolean => method === 'TCP'

/** How long it took; `<` when the command around it did more, so it took at most that. */
const timeLabel = (call: NetCall): string => {
  const { isTimeOwn, startedAt, endedAt } = call
  if (endedAt === null) return '…'
  if (isSeen(call)) return endedAt === startedAt ? '–' : `~${formatMs(endedAt - startedAt)}`
  return `${isTimeOwn ? '' : '<'}${formatMs(endedAt - startedAt)}`
}

/** The response's size; for a call only seen from outside, what its connections received. */
const sizeLabel = ({ responseBody, connection }: NetCall): string => {
  const size = responseBody?.length ?? connection?.received
  return size === undefined ? '' : formatBytes(size)
}

const inputOf = ({ model }: NetCall): number =>
  model?.usage === null || model?.usage === undefined ? 0 : model.usage.input_tokens + model.usage.cache_read_input_tokens + model.usage.cache_creation_input_tokens

const nameOf = (call: NetCall): string => {
  if (isSeen(call) && (call.connection?.addresses.length ?? 0) > 1) return `${call.name} · ${call.connection?.addresses.length} addresses`
  if (call.model === undefined) return call.statuses.length > 1 ? `${call.name} ×${call.statuses.length}` : call.name
  return call.model.usage === null ? `${call.model.messageCount} messages` : `${formatTokens(inputOf(call))} in, ${formatTokens(call.model.usage.output_tokens)} out`
}

/** Far more than a row shows, and little enough to mask on every draw. */
const MAX_ROW_TEXT = 4096
const shown = (call: NetCall, text: string, isRaw: boolean): string => safeText(isRaw ? text.slice(0, MAX_ROW_TEXT) : maskCallText(call, text.slice(0, MAX_ROW_TEXT)))

/** Where a call falls in the time the rows on screen span, as Chrome's waterfall draws it. */
const barOf = (call: NetCall, from: number, to: number, now: number): string => {
  const cells = BAR - 2
  const span = Math.max(1, to - from)
  const start = Math.min(cells - 1, Math.floor(((call.startedAt - from) / span) * cells))
  const length = Math.max(1, Math.round((((call.endedAt ?? now) - call.startedAt) / span) * cells))
  return `  ${' '.repeat(start)}${'━'.repeat(Math.min(length, cells - start))}`
}

/** What a row says of a call. A command shows as itself, masked before its lines are joined so no secret is split. */
const rowName = (call: NetCall, isRaw: boolean): string => {
  if (call.kind !== 'command') return shown(call, nameOf(call), isRaw)
  if (call.command === undefined) return 'dropped to make room for newer calls'
  const text = call.command.text.slice(0, MAX_ROW_TEXT)
  const line = (isRaw ? text : maskCallText(call, text)).replace(/\\?\s+/g, ' ').trim()
  // Where it ran would push out what it ran.
  return safeText(line.replace(/^cd (?:"[^"]*"|'[^']*'|[^\s;&|"']+) ?(?:&&|;) ?(?=\S)/, ''))
}

const callRow = (call: NetCall, isSelected: boolean, columns: number, isRaw: boolean, bar: string | null): NetRow => {
  const isNarrow = columns < MIN_SIZE_COLUMNS
  const methodWidth = isNarrow ? 5 : METHOD
  const room = columns - 2 - STATUS - methodWidth - (isNarrow ? 0 : SIZE) - TIME - (bar === null ? 0 : BAR)
  const whereWidth = Math.max(MIN_WHERE, Math.min(20, Math.floor(room * 0.4)))
  return {
    key: `net-${call.id}`,
    callId: call.id,
    cells: [
      { text: isSelected ? '› ' : '  ', tone: 'accent' },
      { text: cell(statusLabel(call), STATUS), tone: toneOf(call) },
      { text: cell(shown(call, call.method, isRaw), methodWidth), tone: 'dim' },
      { text: cell(shown(call, call.where, isRaw), whereWidth), tone: call.place === 'local' ? 'accent' : 'value' },
      { text: cell(rowName(call, isRaw), Math.max(4, room - whereWidth)), tone: 'value' },
      ...(isNarrow ? [] : [{ text: right(sizeLabel(call), SIZE), tone: 'dim' as const }]),
      { text: right(timeLabel(call), TIME), tone: 'dim' },
      ...(bar === null ? [] : [{ text: bar, tone: toneOf(call) }]),
    ],
  }
}

/** The tab's list: a line of totals, then the calls that fit, oldest first, around the picked one. */
export const netListRows = (log: NetLog, filter: NetFilter, selected: number | null, isRaw: boolean, columns: number, budget: number, now: number, isWatching = true): readonly NetRow[] => {
  const calls = filterCalls(log.calls, filter)
  const count = (outcome: NetCall['outcome']): number => calls.filter(call => call.outcome === outcome).length
  const [running, failed] = [count('running'), count('failed')]
  const head: NetRow = {
    key: 'net-head',
    cells: [
      { text: gutter('net'), tone: 'label' },
      { text: `${filter} ${calls.length}`, tone: 'value' },
      { text: running > 0 ? ` · ${running} running` : '', tone: 'accent' },
      { text: failed > 0 ? ` · ${failed} failed` : '', tone: 'alert' },
      { text: `${log.dropped > 0 ? ` · ${log.dropped} older dropped` : ''}${isRaw ? ' · secrets shown' : ''}${isWatching ? '' : ' · not watching connections'}`, tone: 'dim' },
    ],
  }
  if (calls.length === 0) {
    const text = filter === 'all' ? 'No calls yet. Claude’s requests show here as it works.' : `No ${filter} calls yet.`
    return budget < 2 ? [{ key: 'net-empty', cells: [{ text, tone: 'dim' }] }] : [head, { key: 'net-empty', cells: [{ text, tone: 'dim' }] }]
  }
  const room = Math.max(1, budget - 1)
  const current = selectedCall(calls, selected)
  const at = calls.findIndex(call => call.id === current?.id)
  // Down to the newest while it follows; otherwise the picked row stays inside the window.
  const start = Math.max(0, Math.min(calls.length - room, at - Math.floor(room / 2)))
  const visible = calls.slice(start, start + room)
  const hasBars = columns >= MIN_BAR_COLUMNS
  const from = Math.min(...visible.map(call => call.startedAt))
  const to = Math.max(...visible.map(call => call.endedAt ?? now))
  const rows = visible.map(call => callRow(call, call.id === current?.id, columns, isRaw, hasBars ? barOf(call, from, to, now) : null))
  return budget < 2 ? rows : [head, ...rows]
}

/** JSON laid out to read; anything else as it came. */
const pretty = (text: string): string => {
  if (!/^\s*[[{]/.test(text)) return text
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    // Not JSON after all, or cut short: shown as it is.
    return text
  }
}

const readable = (call: NetCall, text: string, isRaw: boolean): string => (isRaw ? text : maskCallText(call, text.replace(/\t/g, '  ')))
const headersText = (call: NetCall, headers: readonly string[], isRaw: boolean): string =>
  headers.map(header => (isRaw ? header : maskHeader(call, header))).join('\n')

/** A long line wrapped by cells, so paging counts what is really on screen. */
const wrapped = (line: string, width: number): readonly string[] => {
  const flat = safeText(line.replace(/\t/g, '  '))
  return flat === '' ? [' '] : wrapText(flat, width)
}

type Section = { readonly title: string; readonly text: string; readonly cutFrom?: number }

const bodySection = (title: string, body: NetText | null): readonly Section[] =>
  body === null || body.text === '' ? [] : [{ title, text: pretty(body.text), ...(body.length > body.text.length ? { cutFrom: body.length } : {}) }]

const modelFacts = (call: NetCall): readonly string[] => {
  const { model } = call
  if (model === undefined) return []
  const { usage } = model
  const input = inputOf(call)
  return [
    `model: ${model.model}${model.effort === undefined ? '' : `, effort ${model.effort}`}`,
    `messages: ${model.messageCount}`,
    ...(model.firstTokenMs === null ? [] : [`first reply after: ${formatMs(model.firstTokenMs)}`]),
    ...(model.stopReason === null ? [] : [`stopped: ${model.stopReason}`]),
    ...(usage === null ? [] : [
      `input: ${formatTokens(input)} tokens, ${input === 0 ? 0 : Math.round((usage.cache_read_input_tokens / input) * 100)}% from the cache`,
      `output: ${formatTokens(usage.output_tokens)} tokens`,
    ]),
  ]
}

const factsOf = (call: NetCall, now: number): readonly string[] => [
  ...(call.kind === 'model' || call.url === '' ? [] : [`url: ${call.url}`]),
  `status: ${call.statuses.length > 0 ? call.statuses.map(status => (status === 0 ? 'no answer' : String(status))).join(', ') : call.outcome === 'done' ? 'not shown by the command' : call.outcome}`,
  isSeen(call) && call.endedAt === call.startedAt ? 'time: seen once' : `time: ${call.endedAt === null ? 'so far ' : isSeen(call) ? 'about ' : call.isTimeOwn ? '' : 'at most '}${formatMs((call.endedAt ?? now) - call.startedAt)}`,
  ...(call.responseBody === null ? [] : [`size: ${formatBytes(call.responseBody.length)}`]),
  ...(call.connection === undefined ? [] : [
    `connected to: ${call.connection.addresses.join(', ')}`,
    `traffic: ${formatBytes(call.connection.received)} in, ${formatBytes(call.connection.sent)} out`,
  ]),
  ...modelFacts(call),
  ...(call.note === undefined ? [] : [call.note]),
]

/** Everything kept of one call, as lines `width` cells wide. */
export const detailLines = (call: NetCall, isRaw: boolean, width: number, now: number): readonly NetRow[] => {
  const isModel = call.kind === 'model'
  const isCommand = call.kind === 'command'
  const reply = isModel ? 'reply' : isCommand ? 'output' : 'response'
  const sections: readonly Section[] = [
    { title: isModel ? `model · ${shortModel(call.model?.model ?? '')}` : isCommand ? 'command' : `${call.method} · ${call.where}`, text: factsOf(call, now).join('\n') },
    ...(isCommand ? bodySection('what ran', call.command ?? null) : []),
    ...(call.requestHeaders.length === 0 ? [] : [{ title: 'request headers', text: headersText(call, call.requestHeaders, isRaw) }]),
    ...bodySection(isModel ? 'messages sent' : 'request', call.requestBody),
    ...(call.responseHeaders.length === 0 ? [] : [{ title: 'response headers', text: headersText(call, call.responseHeaders, isRaw) }]),
    ...(!isRaw && call.responseBody !== null && printsSecret(call)
      ? [{ title: reply, text: 'This command prints a secret, so its output is hidden. Press m to show it.' }]
      : bodySection(reply, call.responseBody)),
    ...(isCommand ? [] : bodySection('command', call.command ?? null)),
  ]
  return sections.flatMap(({ title, text, cutFrom }, section): readonly NetRow[] => [
    { key: `s${section}`, cells: [{ text: safeText(readable(call, title, isRaw)), tone: 'accent' }] },
    ...readable(call, text, isRaw).split(/\r?\n/).flatMap(line => wrapped(line, Math.max(10, width)))
      .map((line, index): NetRow => ({ key: `s${section}-${index}`, cells: [{ text: line, tone: 'value' }] })),
    ...(cutFrom === undefined ? [] : [{ key: `s${section}-cut`, cells: [{ text: `… cut: ${formatBytes(cutFrom)} in all`, tone: 'dim' as const }] }]),
  ])
}

/** Where to start when the call has fewer lines than when it was scrolled, as after masking. */
export const keptDetail = (line: number, count: number, page: number): number =>
  line < count ? line : Math.max(0, Math.floor((count - 1) / page) * page)

/** The first line a page forward or back starts at; it stays put at either end. */
export const turnedDetail = (line: number, by: number, count: number, page: number): number => {
  const next = line + by * page
  return next < 0 ? 0 : next >= count ? line : next
}
