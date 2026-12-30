import type { NetPlace } from '../types'
import { targetOf } from './netParse'

/** A process of a watched command: what it runs and who started it. */
export type Proc = { readonly pid: number; readonly ppid: number; readonly args: string }
/** One connection a process holds, as `nettop` lists it. */
export type Flow = { readonly pid: number; readonly program: string; readonly host: string; readonly port: string; readonly localPort: string; readonly received: number; readonly sent: number }

/** What was seen of a call's connections. Bytes are those of the whole connection, encryption included. */
export type NetConnection = { readonly addresses: readonly string[]; readonly received: number; readonly sent: number }

/** More processes than this are not asked about at once. */
const MAX_PIDS = 64
/** What Claude Code's shell line holds after the command: its input, then where it ended up. */
const AFTER_COMMAND = /^(?:devnull)?(?:pwd|$)/

/** Who started whom, for every process; what each runs is asked only of the command's own. */
export const FAMILY_ARGV: readonly string[] = ['/bin/ps', '-A', '-o', 'pid=,ppid=']
export const argsArgv = (pids: readonly number[]): readonly string[] => ['/bin/ps', '-ww', '-o', 'pid=,ppid=,args=', '-p', pids.slice(0, MAX_PIDS).join(',')]

/** The processes `ps` listed, by id. Newlines in arguments come as `\012`. */
export const parseProcs = (text: string): ReadonlyMap<number, Proc> => new Map(text.split('\n').flatMap(line => {
  const match = /^\s*(\d+)\s+(\d+)(?:\s+(.*))?$/.exec(line)
  return match === null ? [] : [[Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]), args: (match[3] ?? '').trimEnd() }] as const]
}))

export const childrenOf = (procs: ReadonlyMap<number, Proc>, parent: number): readonly number[] => [...procs.values()].filter(({ ppid }) => ppid === parent).map(({ pid }) => pid)

/** Letters and digits alone: the shell is given the command quoted once more, and `ps` escapes it again. */
const bare = (text: string): string => text.replace(/\\\d{3}|M-\^?./g, '').replace(/[^A-Za-z0-9]/g, '')

/** The shell Claude Code started for `command`: its own child, not yet followed for another call. */
export const findShell = (procs: ReadonlyMap<number, Proc>, hostPid: number, command: string, taken: ReadonlySet<number>): number | undefined => {
  if (bare(command) === '') return undefined
  // Whole, so `npm run` is not taken for `npm run dev`; the newest of two alike is this one.
  const wanted = `eval${bare(command)}`
  const isIts = (args: string): boolean => {
    const line = bare(args)
    const at = line.lastIndexOf(wanted)
    return at >= 0 && AFTER_COMMAND.test(line.slice(at + wanted.length))
  }
  return [...procs.values()].findLast(({ pid, ppid, args }) => ppid === hostPid && !taken.has(pid) && /^\S*sh\s/.test(args) && isIts(args))?.pid
}

/** A process and everything it started, itself first; empty once it is gone. */
export const treeFrom = (procs: ReadonlyMap<number, Proc>, root: number): ReadonlyMap<number, Proc> => {
  const children = new Map<number, Proc[]>()
  for (const proc of procs.values()) children.set(proc.ppid, [...(children.get(proc.ppid) ?? []), proc])
  const tree = new Map<number, Proc>()
  const first = procs.get(root)
  const waiting = first === undefined ? [] : [first]
  for (let proc = waiting.shift(); proc !== undefined; proc = waiting.shift()) {
    if (tree.has(proc.pid)) continue
    tree.set(proc.pid, proc)
    waiting.push(...(children.get(proc.pid) ?? []))
  }
  return tree
}

/** Asks only about the given processes, so no other app's traffic is read. */
export const socketsArgv = (pids: readonly number[]): readonly string[] =>
  ['/usr/bin/nettop', '-L', '1', '-n', '-x', '-J', 'bytes_in,bytes_out', ...pids.slice(0, MAX_PIDS).flatMap(pid => ['-p', String(pid)])]

/** `1.2.3.4:443`, or `::1.443` for IPv6. */
const endOf = (text: string, isV6: boolean): { readonly host: string; readonly port: string } => {
  const at = text.lastIndexOf(isV6 ? '.' : ':')
  return { host: text.slice(0, at), port: text.slice(at + 1) }
}

/** The connections the processes opened; those others made to a port they listen on are left out. */
export const parseFlows = (text: string): readonly Flow[] => {
  const flows: Flow[] = []
  const listening = new Set<string>()
  let owner: { readonly pid: number; readonly program: string } | undefined
  for (const line of text.split('\n')) {
    const flow = /^(?:tcp|udp)([46]) ([^,]+)<->([^,]+),(\d*),(\d*)/.exec(line)
    if (flow === null) {
      const named = /^(.+)\.(\d+),/.exec(line)
      if (named !== null) owner = { pid: Number(named[2]), program: named[1] ?? '' }
      continue
    }
    const isV6 = flow[1] === '6'
    const local = endOf(flow[2] ?? '', isV6)
    const remote = endOf(flow[3] ?? '', isV6)
    if (remote.host === '*' || remote.port === '*') {
      listening.add(local.port)
      continue
    }
    if (owner !== undefined) flows.push({ ...owner, ...remote, localPort: local.port, received: Number(flow[4]), sent: Number(flow[5]) })
  }
  return flows.filter(({ localPort }) => !listening.has(localPort))
}

/** Where a connection goes, in the tab's words. */
export const flowTarget = ({ host, port }: Pick<Flow, 'host' | 'port'>): { readonly place: NetPlace; readonly where: string } => {
  const { place, where } = targetOf(`tcp://${host.includes(':') ? `[${host}]` : host}:${port}`)
  return { place: /^(?:fe80|f[cd][0-9a-f]{2}):/i.test(host) ? 'local' : place, where }
}

const RUNNER = /^(?:python|node|ruby|bun|deno|perl|php)$/
const baseName = (path: string): string => path.split('/').pop() ?? ''
/** `Python3.12` and `python3` are one program here. */
const programName = (word: string): string => baseName(word).toLowerCase().replace(/[\d.]+$/, '')

/** The names a process goes by: its program, and for a runner the script or module it runs. */
const namesOf = ({ args }: Proc): readonly string[] => {
  const [first = '', second = '', third = ''] = args.split(/\s+/)
  const program = programName(first)
  return RUNNER.test(program) ? [program, programName(second === '-m' ? third : second)] : [program]
}

/**
 * Whether a process belongs to `tool`: it, or what started it inside the command, goes by that name
 * and, when a `verb` is given, runs with it, so `npm test` is not taken for `npm ci`.
 */
export const isRunBy = (tree: ReadonlyMap<number, Proc>, pid: number, tool: string, verb?: string): boolean => {
  const wanted = programName(tool)
  const seen = new Set<number>()
  for (let proc = tree.get(pid); proc !== undefined && !seen.has(proc.pid); proc = tree.get(proc.ppid)) {
    if (namesOf(proc).includes(wanted) && (verb === undefined || proc.args.split(/\s+/).includes(verb))) return true
    seen.add(proc.pid)
  }
  return false
}

/** What a row calls a process: `node sync.mjs`. Only a script's file name is taken from its arguments. */
export const processLabel = (program: string, proc: Proc | undefined): string => {
  const [first = '', ...rest] = (proc?.args ?? '').split(/\s+/)
  if (!RUNNER.test(programName(first))) return program
  const script = rest[0] === '-m' ? rest[1] : rest.find(word => !word.startsWith('-') && /\.\w{1,4}$|\/\.?bin\//.test(word))
  return script === undefined ? program : `${program.toLowerCase()} ${baseName(script)}`
}
