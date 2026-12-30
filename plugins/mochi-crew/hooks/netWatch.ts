/**
 * Sees which connections a shell command really opens, on macOS: while it runs, `ps` tells its
 * processes and `nettop` their connections. It looks every so often, off the command's path, and
 * changes nothing about it. No root is needed, and no other app's connections are asked for.
 */

import type { EngineInterface } from 'claude-code'

import { freshMarker } from './badge'
import { parseProcessTable, processTableArgv } from './badgeTty'
import type { NetCall, NewCall } from './netLog'
import type { HttpRequest } from './netParse'
import { targetOf } from './netParse'
import type { Flow, NetConnection, Proc } from './netSockets'
import { FAMILY_ARGV, argsArgv, childrenOf, findShell, flowTarget, isRunBy, parseFlows, parseProcs, processLabel, socketsArgv, treeFrom } from './netSockets'

/** Most commands end before the first look, and cost nothing. */
const FIRST_LOOK_MS = 60
const LOOK_TIMEOUT_MS = 3_000
const RETRY_MS = 1_000
/** A server left in the background is followed this long. */
const MAX_BACKGROUND_MS = 10 * 60_000
/** Commands followed at once; past it one runs unwatched. */
const MAX_WATCHED = 4
/** How long to look for the command's shell before giving up on it. */
const MAX_SEARCH_MS = 5_000
const MAX_ADDRESSES = 20
const SEEN_NOTE = 'Seen by looking at the command’s connections every so often: times are rough, a very short call can be missed, and what was said is not known.'

/** How long until the next look: often at first, when most calls are made, then seldom. */
export const lookDelay = (age: number): number => (age < 1_500 ? 50 : age < 15_000 ? 500 : age < 60_000 ? 1_000 : 2_000)

/** How the watcher writes to the log, which stays in its own module. */
export type Report = {
  readonly add: (call: NewCall) => number | undefined
  readonly change: (id: number, what: Partial<Omit<NetCall, 'id'>>) => void
}

/** The requests already read from the command's text, and the rows they have. */
export type Listed = { readonly requests: readonly HttpRequest[]; readonly ids: readonly number[] }

export type Watching = {
  /** The command's own rows, once they are in the log. */
  readonly list: (listed: Listed) => void
  /** The tool call came back; a command left in the background is followed until it ends. */
  readonly end: (isBackground: boolean) => void
}

type SeenFlow = Flow & { readonly firstAt: number; readonly lastAt: number }

/** Claude Code's own process, which starts every command's shell. */
let hostPid: number | undefined
const shells = new Set<number>()
let watchedCount = 0
let generation = 0
// Undefined until first asked; false for good once the tools turn out not to work here.
let isSupported: boolean | undefined
let failures = 0
/** One slow look on a busy machine is no reason to stop; this many in a row are. */
const MAX_FAILURES = 3

/** False once it is known that connections cannot be looked at here. */
export const canWatch = (): boolean => isSupported !== false

/** Stops every watch: the conversation ended, and its rows with it. */
export const stopWatching = (): void => {
  generation += 1
}

function logDebug($: EngineInterface, error: unknown): void {
  $.ui.log(`mochi-crew: net could not look at connections: ${String(error)}`, { to: 'debug' })
}

async function findHost($: EngineInterface): Promise<number> {
  const marker = freshMarker()
  const table = await $.process.run(processTableArgv(marker), { timeoutMs: LOOK_TIMEOUT_MS })
  const { startPid } = parseProcessTable(table.stdout, marker)
  if (startPid === undefined) throw new Error('its own process was not found')
  return startPid
}

const connectionOf = (flows: readonly SeenFlow[]): NetConnection => ({
  addresses: [...new Set(flows.map(({ host, port }) => (host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`)))].slice(0, MAX_ADDRESSES),
  received: flows.reduce((sum, flow) => sum + flow.received, 0),
  sent: flows.reduce((sum, flow) => sum + flow.sent, 0),
})

const placeOfRequest = ({ service, url }: HttpRequest): string => service?.place ?? targetOf(url).place

/**
 * The listed request a connection belongs to: the only one its tool made, or the only one of them
 * going to such a place. Null when it is one of several and which cannot be told.
 */
const requestOf = (flow: Flow, tree: ReadonlyMap<number, Proc>, { requests, ids }: Listed): number | null | undefined => {
  const byTool = requests.flatMap((request, index) => (isRunBy(tree, flow.pid, request.tool, request.verb) ? [{ request, id: ids[index] }] : []))
  if (byTool.length === 0) return undefined
  if (byTool.length === 1) return byTool[0]?.id ?? null
  const byPlace = byTool.filter(({ request }) => placeOfRequest(request) === flowTarget(flow).place)
  return byPlace.length === 1 ? byPlace[0]?.id ?? null : null
}

/** Follows a command from the moment it starts. Never awaited by it. */
export function watchConnections($: EngineInterface, command: string, agentId: string | undefined, report: Report): Watching {
  const born = generation
  const flows = new Map<string, SeenFlow>()
  /** Connections of each row: by the id of a listed call, or a key for one only seen here. */
  const owners = new Map<string, { readonly id: number; readonly isListed: boolean; readonly keys: Set<string>; shown: string }>()
  let listed: Listed = { requests: [], ids: [] }
  let startedAt: number | null = null
  let shell: number | undefined
  let state: 'running' | 'background' | 'over' = 'running'
  let timer: { cancel: () => void } | undefined
  let isLooking = false
  let isClosed = false

  const close = (): void => {
    if (isClosed) return
    isClosed = true
    timer?.cancel()
    watchedCount -= 1
    if (shell !== undefined) shells.delete(shell)
    if (born !== generation) return
    for (const { id, isListed, keys } of owners.values()) {
      if (!isListed) report.change(id, { outcome: 'done', endedAt: Math.max(...[...keys].map(key => flows.get(key)?.lastAt ?? 0)) })
    }
  }

  const note = (flow: Flow, tree: ReadonlyMap<number, Proc>, now: number): void => {
    const key = `${flow.pid} ${flow.localPort} ${flow.host} ${flow.port}`
    const before = flows.get(key)
    flows.set(key, { ...flow, received: Math.max(flow.received, before?.received ?? 0), sent: Math.max(flow.sent, before?.sent ?? 0), firstAt: before?.firstAt ?? now, lastAt: now })
    if (before !== undefined) return
    const request = requestOf(flow, tree, listed)
    if (request === null) return
    const label = processLabel(flow.program, tree.get(flow.pid))
    const { place, where } = flowTarget(flow)
    // One service may answer from many addresses, so those outside share a row by port.
    const owner = request === undefined ? `${label} ${place === 'local' ? where : flow.port}` : `#${request}`
    const known = owners.get(owner)
    if (known !== undefined) {
      known.keys.add(key)
      return
    }
    const id = request ?? report.add({ kind: 'http', method: 'TCP', place, where, name: label, url: '', startedAt: now, note: SEEN_NOTE, ...(agentId === undefined ? {} : { agentId }) })
    if (id !== undefined) owners.set(owner, { id, isListed: request !== undefined, keys: new Set([key]), shown: '' })
  }

  const run = async (argv: readonly string[]): Promise<string> => (await $.process.run(argv, { timeoutMs: LOOK_TIMEOUT_MS })).stdout

  /** The command's shell among Claude Code's children, once it has started. */
  const seekShell = async (family: ReadonlyMap<number, Proc>, host: number): Promise<number | undefined> => {
    const fresh = childrenOf(family, host).filter(pid => !shells.has(pid))
    const found = fresh.length === 0 ? undefined : findShell(parseProcs(await run(argsArgv(fresh))), host, command, shells)
    // Another watch may have taken it while this one asked.
    if (found === undefined || shells.has(found)) return undefined
    shells.add(found)
    return found
  }

  /** One look; answers whether there is any use in another. */
  const look = async (): Promise<boolean> => {
    isSupported ??= (await $.session.info()).platform === 'macos'
    if (!isSupported) return false
    hostPid ??= await findHost($)
    const family = parseProcs(await run(FAMILY_ARGV))
    shell ??= await seekShell(family, hostPid)
    // The first command of a session waits for Claude Code to read the shell's settings.
    if (shell === undefined) return startedAt === null || (await $.clock.now()) - startedAt < MAX_SEARCH_MS
    const pids = [...treeFrom(family, shell).keys()]
    if (pids.length === 0) return false
    const [sockets, args] = await Promise.all([run(socketsArgv(pids)), run(argsArgv(pids))])
    const now = await $.clock.now()
    if (born !== generation) return false
    const tree = parseProcs(args)
    failures = 0
    for (const flow of parseFlows(sockets)) note(flow, tree, now)
    for (const owner of owners.values()) {
      const connection = connectionOf([...owner.keys].flatMap(key => flows.get(key) ?? []))
      const shown = `${connection.addresses.join()} ${connection.received} ${connection.sent}`
      // Unchanged figures would only redraw the tab.
      if (shown === owner.shown) continue
      owner.shown = shown
      report.change(owner.id, { connection })
    }
    return true
  }

  const wait = (ms: number): void => {
    timer = $.clock.after(ms, () => {
      void step().catch((error: unknown) => {
        logDebug($, error)
        failures += 1
        if (failures >= MAX_FAILURES) isSupported = false
        if (isSupported === false || state === 'over') close()
        else if (!isClosed) wait(RETRY_MS)
      })
    })
  }

  const step = async (): Promise<void> => {
    if (isClosed) return
    isLooking = true
    const isUseful = await look().finally(() => { isLooking = false })
    const now = await $.clock.now()
    startedAt ??= now
    if (!isUseful || state === 'over' || born !== generation || (state === 'background' && now - startedAt > MAX_BACKGROUND_MS)) close()
    else wait(lookDelay(now - startedAt))
  }

  if (isSupported === false || watchedCount >= MAX_WATCHED) isClosed = true
  else {
    watchedCount += 1
    wait(FIRST_LOOK_MS)
  }
  return {
    list: known => { listed = known },
    end: isBackground => {
      state = isBackground ? 'background' : 'over'
      // A look under way closes it once it has written what it saw.
      if (!isBackground && !isLooking) close()
    },
  }
}
