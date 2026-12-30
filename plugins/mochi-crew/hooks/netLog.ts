import type { NetFilter, NetPlace } from '../types'
import type { UsageCounts } from './meter'
import type { NetConnection } from './netSockets'

/** Text kept from a call, and how long it was before it was cut. */
export type NetText = { readonly text: string; readonly length: number }

/** What a model request adds to a row. */
export type ModelCall = {
  readonly model: string
  readonly effort?: string
  readonly messageCount: number
  readonly firstTokenMs: number | null
  readonly stopReason: string | null
  readonly usage: UsageCounts | null
}

/** `done`: it ended, but nothing says how, so nothing is claimed. */
export type NetOutcome = 'running' | 'ok' | 'failed' | 'done'

/** One call as the Net tab keeps it, unmasked: memory only, never $.state and never disk. */
export type NetCall = {
  readonly id: number
  /** `command`: a shell command that names no request of its own. */
  readonly kind: 'http' | 'mcp' | 'model' | 'command'
  readonly method: string
  readonly place: NetPlace
  readonly where: string
  readonly name: string
  readonly agentId?: string
  readonly startedAt: number
  readonly endedAt: number | null
  /** The time is this call's alone, not that of a command doing more. */
  readonly isTimeOwn: boolean
  readonly outcome: NetOutcome
  readonly statuses: readonly number[]
  readonly requestHeaders: readonly string[]
  readonly requestBody: NetText | null
  readonly responseHeaders: readonly string[]
  readonly responseBody: NetText | null
  /** The full URL, or the MCP tool's name. */
  readonly url: string
  /** The shell command it was read from. */
  readonly command?: NetText
  readonly model?: ModelCall
  /** What was seen of its connections while the command ran. */
  readonly connection?: NetConnection
  readonly note?: string
}

/** What is known of a call before it has an id. */
export type NewCall = Pick<NetCall, 'kind' | 'method' | 'place' | 'where' | 'name' | 'url' | 'startedAt'> & Partial<NetCall>

export type NetLog = { readonly calls: readonly NetCall[]; readonly nextId: number; readonly dropped: number }

export const EMPTY_LOG: NetLog = { calls: [], nextId: 1, dropped: 0 }

const MAX_CALLS = 500
/** Kept of one body. */
export const MAX_BODY = 64 * 1024
/** Kept of all bodies together; past it the oldest lose theirs. */
const MAX_TOTAL = 16 * 1024 * 1024

export const netText = (text: string): NetText => ({ text: text.slice(0, MAX_BODY), length: text.length })

const weightOf = (call: NetCall): number =>
  (call.requestBody?.text.length ?? 0) + (call.responseBody?.text.length ?? 0) + (call.command?.text.length ?? 0)

const withoutBodies = (call: NetCall): NetCall => {
  const { command: _command, ...rest } = call
  return { ...rest, requestBody: null, responseBody: null, note: 'Its bodies were dropped to make room for newer calls.' }
}

/** Frees the oldest bodies once all of them together weigh too much. */
const trimmed = (calls: readonly NetCall[], maxTotal: number): readonly NetCall[] => {
  let room = maxTotal
  let isFull = false
  const kept = [...calls]
  for (let at = kept.length - 1; at >= 0; at -= 1) {
    const call = kept[at]
    if (call === undefined) continue
    const weight = weightOf(call)
    isFull ||= weight > room
    if (isFull && weight > 0) kept[at] = withoutBodies(call)
    else room -= weight
  }
  return isFull ? kept : calls
}

/** Adds calls that just began, oldest dropped past the cap. */
export const addCalls = (log: NetLog, fresh: readonly NewCall[]): { readonly log: NetLog; readonly ids: readonly number[] } => {
  const added = fresh.map((call, index): NetCall => ({
    endedAt: null, isTimeOwn: true, outcome: 'running', statuses: [], requestHeaders: [], requestBody: null, responseHeaders: [], responseBody: null,
    ...call,
    id: log.nextId + index,
  }))
  const all = [...log.calls, ...added]
  const calls = all.slice(Math.max(0, all.length - MAX_CALLS))
  return { log: { calls, nextId: log.nextId + added.length, dropped: log.dropped + all.length - calls.length }, ids: added.map(call => call.id) }
}

/** Writes what a call came to. One already dropped, or from before a clear, changes nothing. */
export const changeCall = (log: NetLog, id: number, change: Partial<Omit<NetCall, 'id'>>, maxTotal: number = MAX_TOTAL): NetLog =>
  log.calls.some(call => call.id === id)
    ? { ...log, calls: trimmed(log.calls.map(call => (call.id === id ? { ...call, ...change } : call)), maxTotal) }
    : log

/** How a request went by its statuses: 0 is curl's "no answer". */
export const outcomeOfStatuses = (statuses: readonly number[]): NetOutcome =>
  statuses.length === 0 ? 'done' : statuses.some(status => status === 0 || status >= 400) ? 'failed' : 'ok'

export const NET_FILTERS: readonly NetFilter[] = ['all', 'local', 'external', 'model', 'mcp', 'command']

export const nextFilter = (current: NetFilter): NetFilter => NET_FILTERS[(NET_FILTERS.indexOf(current) + 1) % NET_FILTERS.length] ?? 'all'

export const filterCalls = (calls: readonly NetCall[], filter: NetFilter): readonly NetCall[] =>
  filter === 'all' ? calls : calls.filter(call => (filter === 'command' ? call.kind === 'command' || call.command !== undefined : filter === 'local' || filter === 'external' ? call.kind === 'http' && call.place === filter : call.kind === filter))

/** The call the keys move to from `selected` (null is the newest); past the newest it follows again. */
export const movedSelection = (calls: readonly NetCall[], selected: number | null, by: number): number | null => {
  if (calls.length === 0) return null
  const found = calls.findIndex(call => call.id === selected)
  const at = Math.max(0, (found < 0 ? calls.length - 1 : found) + by)
  return at >= calls.length ? null : calls[at]?.id ?? null
}

/** The picked call, or the newest. */
export const selectedCall = (calls: readonly NetCall[], selected: number | null): NetCall | undefined =>
  calls.find(call => call.id === selected) ?? calls.at(-1)
