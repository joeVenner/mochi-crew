/**
 * The Net tab's wiring: records the calls Claude makes, by its tools and to the model, and answers
 * the tab's keys. It only watches: every call runs as it was, and what is kept stays in this
 * module's memory until the conversation ends.
 * Functions that take `$` and are imported elsewhere are `function` declarations: the plugin
 * validator follows `$` across an import only into those.
 */

import { atom, read, update } from 'claude-code'
import type { EngineInterface, ToolCallResult, TurnStepInput, TurnStepResult } from 'claude-code'

import type { NetView } from '../types'
import { isAbsolutePath } from './fileTree'
import { mcpToolLabel } from './mascot'
import { shortModel } from './meter'
import type { NetCall, NetLog, NetText, NewCall } from './netLog'
import { EMPTY_LOG, MAX_BODY, addCalls, changeCall, filterCalls, movedSelection, netText, nextFilter, outcomeOfStatuses, selectedCall } from './netLog'
import type { HttpRequest, ParsedCommand } from './netParse'
import { parseCommand, targetOf } from './netParse'
import type { HttpReply } from './netResponse'
import { readReplies } from './netResponse'
import type { NetRow } from './netView'
import { detailLines, keptDetail, netListRows, turnedDetail } from './netView'
import type { Watching } from './netWatch'
import { canWatch, stopWatching, watchConnections } from './netWatch'
import { isSecretPath } from './tutorDigest'

export const FRESH_NET_VIEW: NetView = { filter: 'all', selected: null, isOpen: false, line: 0 }
const netView = atom({ plugin: 'mochi-crew', key: 'netView' } as const, FRESH_NET_VIEW)
const isNetRaw = atom({ plugin: 'mochi-crew', key: 'isNetRaw' } as const, false)
const isNetWatching = atom({ plugin: 'mochi-crew', key: 'isNetWatching' } as const, true)
const netRevision = atom({ plugin: 'mochi-crew', key: 'netRevision' } as const, 0)

/** The store key of the choice to show secrets, saved across sessions. */
const RAW_KEY = 'netRaw'
/** The store key of the choice to watch connections, on unless turned off. */
const WATCH_KEY = 'netWatch'
/** A model request's messages shown, newest kept; the rest are counted. */
const MAX_MESSAGES = 12

// Module-local on purpose: bodies may hold secrets, and any plugin can read $.state.
let log: NetLog = EMPTY_LOG
// Lines and page size the open call was last drawn with, so a page key knows how far to go.
let drawn = { lines: 0, page: 1 }
// The open call's lines, kept while nothing about it changed: masking a long body is not free.
let detail: { readonly call: NetCall; readonly key: string; readonly rows: readonly NetRow[] } | undefined

function logDebug($: EngineInterface, what: string, error: unknown): void {
  $.ui.log(`mochi-crew: net could not ${what}: ${String(error)}`, { to: 'debug' })
}

/** Tells an open tab to draw again. Never awaited by a call. */
function bump($: EngineInterface): void {
  void update($, netRevision, current => current + 1).catch((error: unknown) => logDebug($, 'redraw', error))
}

function begin($: EngineInterface, fresh: readonly NewCall[]): readonly number[] {
  const added = addCalls(log, fresh)
  log = added.log
  bump($)
  return added.ids
}

function change($: EngineInterface, id: number, what: Partial<Omit<NetCall, 'id'>>): void {
  log = changeCall(log, id, what)
  bump($)
}

/** The start time, or null when it cannot be told: the call then runs unrecorded. */
async function startTime($: EngineInterface): Promise<number | null> {
  return $.clock.now().catch((error: unknown) => {
    logDebug($, 'read the clock', error)
    return null
  })
}

type Run = () => Promise<ToolCallResult>
/** Reads a finished call's result into its rows. */
type Finish = (ran: ToolCallResult | null, ids: readonly number[], endedAt: number) => void | Promise<void>

/** Runs a call between two notes. The run's own result or failure always goes back as it came. */
async function watch($: EngineInterface, fresh: (startedAt: number) => readonly NewCall[], run: Run, finish: Finish, onBegin?: (ids: readonly number[]) => void): Promise<ToolCallResult> {
  const startedAt = await startTime($)
  if (startedAt === null) return run()
  const ids = begin($, fresh(startedAt))
  onBegin?.(ids)
  let ran: ToolCallResult | null = null
  try {
    ran = await run()
    return ran
  } finally {
    // Off the call's path: the result is already on its way back.
    void $.clock.now().then(endedAt => finish(ran, ids, endedAt)).catch((error: unknown) => {
      logDebug($, 'read a result', error)
      for (const id of ids) change($, id, { outcome: 'done', endedAt: startedAt })
    })
  }
}

const hasFailed = (ran: ToolCallResult | null): boolean => ran === null || ran.deny !== undefined || ran.isError === true
const textOf = (ran: ToolCallResult | null): string => (ran === null ? '' : ran.deny ?? ran.text ?? '')

type BashOutput = { readonly stdout?: unknown; readonly backgroundTaskId?: unknown; readonly persistedOutputSize?: unknown }
/** `size` is the whole output's, which Bash cuts when it is long. */
const bashOutput = (ran: ToolCallResult | null): { readonly text: string; readonly size: number; readonly isBackground: boolean } => {
  if (hasFailed(ran)) return { text: textOf(ran).replace(/^Exit code \d+\n?/, ''), size: 0, isBackground: false }
  const result = (ran?.result ?? {}) as BashOutput
  const size = typeof result.persistedOutputSize === 'number' ? result.persistedOutputSize : 0
  return { text: typeof result.stdout === 'string' ? result.stdout : textOf(ran), size, isBackground: typeof result.backgroundTaskId === 'string' }
}

/** Tools whose exit says whether the request itself worked; curl's does not, unless asked. */
const EXIT_TELLS: ReadonlySet<string> = new Set(['gh', 'wget', 'az', 'git'])

const bashOutcome = (request: HttpRequest, reply: HttpReply, isAlone: boolean, isError: boolean): NetCall['outcome'] => {
  if (reply.statuses.length > 0) return outcomeOfStatuses(reply.statuses)
  // The shell does not wait for what it puts in the background, so its exit says nothing of it.
  if (!isAlone || request.isBackground === true) return 'done'
  return isError ? 'failed' : EXIT_TELLS.has(request.tool) || request.service !== undefined ? 'ok' : 'done'
}

/** The body a request saved to a file, when the file is plainly that: absolute, regular, written since. */
async function savedBody($: EngineInterface, file: string | null, since: number): Promise<{ readonly text: string; readonly length: number } | null> {
  if (file === null || !isAbsolutePath(file) || file.startsWith('/dev/') || file.includes('$') || isSecretPath(file)) return null
  try {
    // The real path is checked too: a linked folder can lead somewhere private. It need not equal
    // `file`, as `/tmp` is itself a link on macOS.
    const stat = await $.fs.stat(file, { resolve: true })
    const { realPath } = stat
    if (realPath === undefined || isSecretPath(realPath)) return null
    // A second of slack: some disks keep coarse times.
    if (stat.kind !== 'file' || stat.isLink || stat.mtimeMs < since - 1000) return null
    return { text: (await $.fs.read(realPath, { length: MAX_BODY })).slice(0, MAX_BODY), length: stat.size }
  } catch (error: unknown) {
    logDebug($, 'read a saved response', error)
    return null
  }
}

async function finishBash($: EngineInterface, parsed: ParsedCommand, since: number, ran: ToolCallResult | null, ids: readonly number[], endedAt: number): Promise<void> {
  const { text, size, isBackground } = bashOutput(ran)
  const outputText = (shown: string): NetText => {
    const kept = netText(shown)
    return { ...kept, length: Math.max(kept.length, size) }
  }
  const isAlone = parsed.partCount === 1
  const isError = hasFailed(ran)
  const replies = isBackground ? [] : readReplies(parsed, text)
  for (const [index, id] of ids.entries()) {
    const request = parsed.requests[index]
    if (request === undefined) continue
    if (isBackground) {
      change($, id, { endedAt, outcome: 'done', isTimeOwn: false, note: 'It runs in the background, so its answer is not seen.' })
      continue
    }
    const reply = replies[index] ?? { statuses: [], headers: [], body: null }
    const { outFile } = request
    // Only the last request to write a file left its response there.
    const isOverwritten = outFile !== null && outFile !== '' && parsed.requests.findLastIndex(other => other.outFile === outFile) !== index
    const body = reply.body !== null ? outputText(reply.body) : isOverwritten ? null : await savedBody($, outFile, since)
    const isShared = body === null && text !== '' && outFile === null
    change($, id, {
      endedAt,
      outcome: bashOutcome(request, reply, isAlone, isError),
      statuses: reply.statuses,
      responseHeaders: reply.headers,
      responseBody: body ?? (isShared ? outputText(text) : null),
      ...(isShared ? { note: 'The response is the output of the whole command.' }
        : isOverwritten ? { note: 'A later request in the command wrote over its response.' } : {}),
    })
  }
}

/** Records a command that names no request: what ran, how it ended and what it printed. */
async function watchCommand($: EngineInterface, command: string, agentId: string | undefined, run: Run): Promise<ToolCallResult> {
  return watch($, startedAt => [{ kind: 'command', method: 'cmd', place: 'unknown', where: 'shell', name: '', url: '', startedAt, command: netText(command), ...(agentId === undefined ? {} : { agentId }) }], run, (ran, [id], endedAt) => {
    if (id === undefined) return
    const { text, size, isBackground } = bashOutput(ran)
    if (isBackground) {
      change($, id, { endedAt, outcome: 'done', note: 'It runs in the background, so its output is not seen.' })
      return
    }
    const kept = netText(text)
    const exitCode = hasFailed(ran) ? /^Exit code (\d+)/.exec(textOf(ran))?.[1] : undefined
    change($, id, {
      endedAt, outcome: hasFailed(ran) ? 'failed' : 'ok', responseBody: text === '' ? null : { ...kept, length: Math.max(kept.length, size) },
      ...(exitCode === undefined ? {} : { note: `It exited with code ${exitCode}.` }),
    })
  })
}

/** Records the requests a shell command makes, or the command itself when it names none. */
async function watchRequests($: EngineInterface, command: string, agentId: string | undefined, watching: Watching | null, run: Run): Promise<ToolCallResult> {
  const parsed = parseCommand(command)
  if (parsed.requests.length === 0) return watchCommand($, command, agentId, run)
  let since = 0
  return watch($, startedAt => {
    since = startedAt
    return parsed.requests.map((request): NewCall => {
      const { path, ...target } = targetOf(request.url)
      const { place, where } = request.service === undefined ? target : { place: request.service.place, where: request.service.name }
      return {
        kind: 'http', method: request.method, place, where, name: request.label ?? path, url: request.url, startedAt, isTimeOwn: parsed.partCount === 1 && request.isBackground !== true,
        requestHeaders: request.headers, requestBody: request.body === null ? null : netText(request.body), command: netText(command),
        ...(agentId === undefined ? {} : { agentId }),
      }
    })
  }, run, (ran, ids, endedAt) => finishBash($, parsed, since, ran, ids, endedAt), ids => watching?.list({ requests: parsed.requests, ids }))
}

/** Records what a shell command says it requests, and the connections it is seen to open. */
export async function watchBash($: EngineInterface, command: string, agentId: string | undefined, run: Run): Promise<ToolCallResult> {
  const isWatching = await read($, isNetWatching).catch(() => false)
  const watching = isWatching ? watchConnections($, command, agentId, { add: call => begin($, [call])[0], change: (id, what) => change($, id, what) }) : null
  let ran: ToolCallResult | null = null
  try {
    ran = await watchRequests($, command, agentId, watching, run)
    return ran
  } finally {
    watching?.end(bashOutput(ran).isBackground)
  }
}

type FetchOutput = { readonly code?: unknown; readonly siteStatus?: unknown; readonly bytes?: unknown; readonly result?: unknown }

/** Records a WebFetch, whose result says its HTTP status. */
export async function watchFetch($: EngineInterface, url: string, agentId: string | undefined, run: Run): Promise<ToolCallResult> {
  const { place, where, path } = targetOf(url)
  return watch($, startedAt => [{ kind: 'http', method: 'GET', place, where, name: path, url, startedAt, ...(agentId === undefined ? {} : { agentId }) }], run, (ran, [id], endedAt) => {
    if (id === undefined) return
    const { code, siteStatus, bytes, result } = (hasFailed(ran) ? {} : ran?.result ?? {}) as FetchOutput
    const status = typeof code === 'number' && code > 0 ? code : typeof siteStatus === 'number' ? siteStatus : undefined
    const text = typeof result === 'string' ? result : textOf(ran)
    change($, id, {
      endedAt,
      statuses: status === undefined ? [] : [status],
      outcome: hasFailed(ran) ? 'failed' : status === undefined ? 'done' : outcomeOfStatuses([status]),
      responseBody: { ...netText(text), ...(typeof bytes === 'number' ? { length: Math.max(bytes, text.length) } : {}) },
      note: 'The response is what Claude was given of the page.',
    })
  })
}

/** Records a web search or an MCP call: what was asked, and what came back as Claude reads it. */
async function watchPlain($: EngineInterface, fresh: Omit<NewCall, 'startedAt'>, run: Run): Promise<ToolCallResult> {
  return watch($, startedAt => [{ ...fresh, startedAt }], run, (ran, [id], endedAt) => {
    if (id !== undefined) change($, id, { endedAt, outcome: hasFailed(ran) ? 'failed' : 'ok', responseBody: netText(textOf(ran)) })
  })
}

export async function watchSearch($: EngineInterface, query: string, agentId: string | undefined, run: Run): Promise<ToolCallResult> {
  return watchPlain($, { kind: 'http', method: 'SEARCH', place: 'external', where: 'web search', name: query, url: query, ...(agentId === undefined ? {} : { agentId }) }, run)
}

/** Keys the engine adds beside a tool's own arguments. */
const ENVELOPE: ReadonlySet<string> = new Set(['tool', 'tool_use_id', 'agentId', 'requestMeta'])

export async function watchMcp($: EngineInterface, e: { readonly tool: string; readonly agentId?: string }, run: Run): Promise<ToolCallResult> {
  const label = mcpToolLabel(e.tool)
  if (label === undefined) return run()
  const [where = '', name = ''] = label.split(' · ')
  const args = Object.fromEntries(Object.entries(e).filter(([key]) => !ENVELOPE.has(key)))
  return watchPlain($, {
    kind: 'mcp', method: 'mcp', place: 'unknown', where, name, url: e.tool, requestBody: netText(JSON.stringify(args)),
    ...(e.agentId === undefined ? {} : { agentId: e.agentId }),
  }, run)
}

/** A model request being recorded. */
export type ModelWatch = { readonly id: number; readonly startedAt: number }

export async function beginModel($: EngineInterface, e: TurnStepInput): Promise<ModelWatch | null> {
  const startedAt = await startTime($)
  if (startedAt === null) return null
  const [id] = begin($, [{
    kind: 'model', method: 'model', place: 'external', where: shortModel(e.model), name: '', url: '', startedAt,
    model: { model: e.model, messageCount: e.messageCount, firstTokenMs: null, stopReason: null, usage: null, ...(e.effort === undefined ? {} : { effort: String(e.effort) }) },
    ...(e.agentId === undefined ? {} : { agentId: e.agentId }),
  }])
  return id === undefined ? null : { id, startedAt }
}

function changeModel($: EngineInterface, { id }: ModelWatch, model: Partial<NonNullable<NetCall['model']>>, rest: Partial<Omit<NetCall, 'id'>> = {}): void {
  const current = log.calls.find(call => call.id === id)?.model
  if (current !== undefined) change($, id, { ...rest, model: { ...current, ...model } })
}

/** The first piece of the answer arrived. Off the stream's path. */
export function noteFirstToken($: EngineInterface, watched: ModelWatch): void {
  void $.clock.now().then(now => changeModel($, watched, { firstTokenMs: now - watched.startedAt })).catch((error: unknown) => logDebug($, 'time a first token', error))
}

/** The response ended; no result means it was stopped or failed on its way. */
export function endModel($: EngineInterface, watched: ModelWatch, result: TurnStepResult | null): void {
  void $.clock.now().then(endedAt => {
    if (result === null) {
      changeModel($, watched, {}, { endedAt, outcome: 'done', note: 'It was stopped before the reply was whole.' })
      return
    }
    const reply = [result.answer, ...result.toolUses.map(use => `${use.name} ${JSON.stringify(use.input, null, 2)}`)].filter(part => part !== '').join('\n\n')
    changeModel($, watched, { stopReason: result.stopReason, usage: result.usage, model: result.usage?.model ?? log.calls.find(call => call.id === watched.id)?.model?.model ?? '' }, {
      endedAt, outcome: result.stopReason === null ? 'failed' : 'ok', responseBody: reply === '' ? null : netText(reply),
    })
  }).catch((error: unknown) => logDebug($, 'read a reply', error))
}

const isMedia = (value: unknown): value is { readonly type: string } =>
  typeof value === 'object' && value !== null && 'type' in value && (value.type === 'image' || value.type === 'document') && 'source' in value

/** Images and documents are named, not spelled out. */
const blockText = (block: { readonly type: string; readonly [field: string]: unknown }): string =>
  block.type === 'text' && typeof block.text === 'string' ? block.text
    : block.type === 'image' || block.type === 'document' ? `[${block.type}]`
    // A tool's result can hold images too.
    : JSON.stringify(block, (_key, value: unknown) => (isMedia(value) ? `[${value.type}]` : value), 2)

/** The newest messages that fit in what is kept, oldest first. */
const latestMessages = (texts: readonly string[]): readonly string[] => {
  let room = MAX_BODY
  const from = texts.findLastIndex(text => (room -= text.length + 2) < 0)
  // The newest one is shown even when it alone is too long.
  return texts.slice(Math.min(from + 1, texts.length - 1)).slice(-MAX_MESSAGES)
}

/** Whether the conversation got shorter after a request, as it does when compacted or rewound. */
const isShortened = (call: NetCall): boolean => {
  const sent = call.model?.messageCount ?? 0
  return log.calls.some(later => later.id > call.id && later.model !== undefined && later.agentId === call.agentId && later.model.messageCount < sent)
}

/** Reads the messages of a model request from the transcript, once, when it is opened. */
async function loadMessages($: EngineInterface, call: NetCall): Promise<void> {
  if (call.model === undefined || call.requestBody !== null) return
  const all = await $.session.messages({ as: 'api', ...(call.agentId === undefined ? {} : { agentId: call.agentId }) })
  if (!Array.isArray(all)) return
  // The transcript has grown since: the request carried its first `messageCount`.
  const isWhole = all.length >= call.model.messageCount && !isShortened(call)
  const sent = isWhole ? all.slice(0, call.model.messageCount) : all
  const latest = latestMessages(sent.slice(-MAX_MESSAGES).map(message => `── ${message.role}\n${message.content.map(blockText).join('\n')}`))
  const earlier = sent.length - latest.length
  const before = call.note === undefined ? '' : `${call.note} `
  change($, call.id, {
    requestBody: netText(latest.join('\n\n')),
    note: isWhole
      ? `${before}${earlier > 0 ? `Showing the newest ${latest.length} of ${sent.length} messages. ` : ''}Claude Code does not share the system prompt.`
      : isShortened(call) ? `${before}The conversation was compacted since, so these are the messages it has now.`
        // It counts some it does not list, such as its own reminders.
        : `${before}Claude Code lists ${all.length} of the ${call.model.messageCount} messages sent, so these are the newest it has now.`,
  })
}

/** Forgets every call: the conversation ended. Ids go on, so a late result finds nothing. */
export async function clearNet($: EngineInterface): Promise<void> {
  stopWatching()
  log = { ...EMPTY_LOG, nextId: log.nextId }
  detail = undefined
  await update($, netView, (): NetView => FRESH_NET_VIEW)
  bump($)
}

export async function loadNet($: EngineInterface): Promise<void> {
  const saved = await $.store.get(RAW_KEY).catch((error: unknown) => {
    logDebug($, 'read the saved choice', error)
    return undefined
  })
  await update($, isNetRaw, () => saved === true)
  const savedWatch = await $.store.get(WATCH_KEY).catch((error: unknown) => {
    logDebug($, 'read the saved choice', error)
    return undefined
  })
  await update($, isNetWatching, () => savedWatch !== false)
}

export async function stepFilter($: EngineInterface): Promise<null> {
  await update($, netView, (current): NetView => ({ ...FRESH_NET_VIEW, filter: nextFilter(current.filter) }))
  return null
}

/** Shows secrets as they are, or masks them again; remembered. */
export async function toggleRaw($: EngineInterface): Promise<string> {
  const isRaw = await update($, isNetRaw, current => !current)
  const isSaved = await $.store.set(RAW_KEY, isRaw).then(() => true, (error: unknown) => {
    logDebug($, 'save the choice', error)
    return false
  })
  return `${isRaw ? 'Secrets show as they are in the net tab.' : 'Secrets are masked again.'}${isSaved ? '' : ' (could not save it for next time)'}`
}

/** Turns looking at commands' connections on or off; remembered. */
export async function toggleWatching($: EngineInterface): Promise<string> {
  const isOn = await update($, isNetWatching, current => !current)
  const isSaved = await $.store.set(WATCH_KEY, isOn).then(() => true, (error: unknown) => {
    logDebug($, 'save the choice', error)
    return false
  })
  return `${isOn ? 'Mochi watches the connections commands open, on macOS.' : 'Commands are listed only by what they say.'}${isSaved ? '' : ' (could not save it for next time)'}`
}

/** Moves the pick in the list, or turns a page of the open call. */
export async function moveNet($: EngineInterface, by: number): Promise<null> {
  await update($, netView, (current): NetView => current.isOpen
    ? { ...current, line: turnedDetail(keptDetail(current.line, drawn.lines, drawn.page), by, drawn.lines, drawn.page) }
    : { ...current, selected: movedSelection(filterCalls(log.calls, current.filter), current.selected, by) })
  return null
}

/** Opens a call, the picked one without an id, or goes back to the list. */
export async function openNet($: EngineInterface, id?: number): Promise<null> {
  const view = await update($, netView, (current): NetView => {
    if (current.isOpen) return { ...current, isOpen: false, line: 0 }
    const picked = id ?? selectedCall(filterCalls(log.calls, current.filter), current.selected)?.id
    return picked === undefined ? current : { ...current, selected: picked, isOpen: true, line: 0 }
  })
  const call = view.isOpen ? log.calls.find(one => one.id === view.selected) : undefined
  if (call !== undefined) await loadMessages($, call).catch((error: unknown) => logDebug($, 'read the messages', error))
  return null
}

/** What the tab draws, and which keys fit it. */
export type NetScreen = { readonly rows: readonly NetRow[]; readonly isOpen: boolean; readonly isRaw: boolean; readonly isWatching: boolean }

export async function readNetKeys($: EngineInterface): Promise<Pick<NetScreen, 'isOpen' | 'isRaw' | 'isWatching'>> {
  return { isOpen: (await read($, netView)).isOpen, isRaw: await read($, isNetRaw), isWatching: await read($, isNetWatching) }
}

/** The tab's lines in `columns` by `budget`; read while drawing, so it follows every change. */
export async function readNetRows($: EngineInterface, columns: number, budget: number, now: number): Promise<readonly NetRow[]> {
  const revision = await read($, netRevision)
  const view = await read($, netView)
  const isRaw = await read($, isNetRaw)
  const call = view.isOpen ? log.calls.find(one => one.id === view.selected) : undefined
  if (view.isOpen && call === undefined) return [{ key: 'net-gone', cells: [{ text: 'That call is no longer kept.', tone: 'dim' }] }]
  if (call === undefined) return netListRows(log, view.filter, view.selected, isRaw, columns, budget, now, (await read($, isNetWatching)) && canWatch())
  const key = `${isRaw}:${columns}:${call.endedAt === null ? revision : ''}`
  if (detail?.call !== call || detail.key !== key) detail = { call, key, rows: detailLines(call, isRaw, columns, now) }
  const page = Math.max(1, budget - 1)
  drawn = { lines: detail.rows.length, page }
  const first = keptDetail(view.line, detail.rows.length, page)
  const last = Math.min(detail.rows.length, first + page)
  const shown = detail.rows.slice(first, last)
  return budget < 2 ? shown : [...shown, { key: 'net-place', cells: [{ text: `lines ${first + 1}–${last} of ${detail.rows.length}`, tone: 'dim' }] }]
}
