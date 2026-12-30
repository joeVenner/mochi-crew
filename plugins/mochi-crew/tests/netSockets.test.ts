import { describe, expect, test } from 'claude-code/testing'
import { findShell, flowTarget, isRunBy, parseFlows, parseProcs, processLabel, socketsArgv, treeFrom } from '../hooks/netSockets'
import { lookDelay } from '../hooks/netWatch'

const PS = [
  '  100     1 claude',
  '  200   100 /bin/zsh -c source /x/snapshot.sh && eval \'npm install \'"\'"\'zod\'"\'"\'\\012node sync.mjs\'',
  '  201   200 npm install zod',
  '  202   201 node /repo/node_modules/.bin/postinstall --key abc',
  '  203   200 /opt/Python.app/Contents/MacOS/Python -m http.client',
  '  300     1 /bin/zsh -c npm install zod node sync.mjs',
  '  301   300 node other.mjs',
].join('\n')
const COMMAND = "npm install 'zod'\nnode sync.mjs"
const procs = parseProcs(PS)

describe('a command’s processes', () => {
  test('its shell is Claude Code’s own child with that command, and is followed once', async () => {
    expect(findShell(procs, 100, COMMAND, new Set())).toBe(200)
    expect(findShell(procs, 100, COMMAND, new Set([200]))).toBe(undefined)
    // Part of another command, or a shell that is not Claude Code's for commands, is not it.
    expect(findShell(procs, 100, 'npm install', new Set())).toBe(undefined)
    const others = parseProcs("7 100 /bin/sh -c npx some-server\n8 100 /bin/zsh -c source s && eval 'npm run dev' < /dev/null && pwd -P >| /tmp/cwd\n9 100 /bin/zsh -c eval 'npm run dev' && pwd -P >| /tmp/cwd")
    expect(findShell(others, 100, 'npm run', new Set())).toBe(undefined)
    expect(findShell(others, 100, 'pwd', new Set())).toBe(undefined)
    expect(findShell(others, 100, 'npm run dev', new Set())).toBe(9)
    expect(findShell(others, 100, 'npm run dev', new Set([9]))).toBe(8)
    expect(findShell(procs, 100, 'npm test', new Set())).toBe(undefined)
    expect(findShell(procs, 100, '…', new Set())).toBe(undefined)
  })

  test('the tree holds what it started and nothing else', async () => {
    expect([...treeFrom(procs, 200).keys()].sort()).toEqual([200, 201, 202, 203])
    expect(treeFrom(procs, 999).size).toBe(0)
    // A process that is its own parent does not loop.
    expect(treeFrom(new Map([[7, { pid: 7, ppid: 7, args: 'x' }]]), 7).size).toBe(1)
  })

  test('a connection is a tool’s when it or what started it runs under that name', async () => {
    const tree = treeFrom(procs, 200)
    expect(isRunBy(tree, 202, 'npm')).toBe(true)
    expect(isRunBy(tree, 203, 'npm')).toBe(false)
    expect(isRunBy(tree, 203, 'python3')).toBe(true)
  })

  test('a label takes a script’s name from the arguments, and no other word', async () => {
    expect(processLabel('node', procs.get(202))).toBe('node postinstall')
    expect(processLabel('Python', procs.get(203))).toBe('python http.client')
    expect(processLabel('mytool', { pid: 1, ppid: 0, args: 'mytool hunter2.js' })).toBe('mytool')
    expect(processLabel('node', { pid: 1, ppid: 0, args: 'node -e secret' })).toBe('node')
    expect(processLabel('gone', undefined)).toBe('gone')
  })
})

describe('connections', () => {
  const NETTOP = [
    ',bytes_in,bytes_out,', '2.1.358.11,0,0,', 'node.12,500,60,',
    'tcp4 192.168.1.2:50684<->104.16.2.34:443,468,18,', 'tcp6 ::1.50683<->::1.5432,20,30,',
    'tcp6 *.39417<->*.*,,,', 'tcp6 ::1.39417<->::1.50999,1,1,', 'udp4 *:5353<->*:*,,,', 'nonsense',
  ].join('\n')

  test('reads address, port and bytes, and leaves out what others opened to it', async () => {
    expect(parseFlows(NETTOP)).toEqual([
      { pid: 12, program: 'node', host: '104.16.2.34', port: '443', localPort: '50684', received: 468, sent: 18 },
      { pid: 12, program: 'node', host: '::1', port: '5432', localPort: '50683', received: 20, sent: 30 },
    ])
    expect(parseFlows('')).toEqual([])
  })

  test('says local or external in the tab’s words', async () => {
    expect(flowTarget({ host: '104.16.2.34', port: '443' })).toEqual({ place: 'external', where: '104.16.2.34:443' })
    expect(flowTarget({ host: '::1', port: '5432' })).toEqual({ place: 'local', where: 'local :5432' })
    expect(flowTarget({ host: '127.0.0.1', port: '80' })).toEqual({ place: 'local', where: 'local :80' })
    expect(flowTarget({ host: 'fe80::1%en0', port: '22' }).place).toBe('local')
  })

  test('only the command’s processes are asked about, and not too many', async () => {
    expect(socketsArgv([5, 6]).slice(-4)).toEqual(['-p', '5', '-p', '6'])
    expect(socketsArgv(Array.from({ length: 500 }, (_, pid) => pid)).filter(arg => arg === '-p')).toHaveLength(64)
  })

  test('it looks less often the longer a command runs', async () => {
    const delays = [0, 5_000, 30_000, 120_000].map(lookDelay)
    expect(delays).toEqual([...delays].sort((a, b) => a - b))
  })
})
