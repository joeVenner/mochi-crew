import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type $ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const PROPS = { title: 'Mochi', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as const

type Host = { readonly clock: ReturnType<typeof mock.clock>; readonly runs: string[]; flows: string; tree: string; isBroken: boolean; release: () => void }

/** A Mac whose command runs until released, with the processes and connections a test gives it. */
const mac = (on: On, over: { platform?: string; isBackground?: boolean } = {}): Host => {
  const host: Host = { clock: mock.clock(on), runs: [], flows: '', tree: '', isBroken: false, release: () => undefined }
  const running = new Promise<void>(resolve => { host.release = resolve })
  let command = ''
  mock.store(on)
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.info', () => ({ value: { sessionId: 's', platform: over.platform ?? 'macos' } as never }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('env.get', () => ({ value: undefined }))
  on('tool.call', { tool: 'Bash' }, (_$, e, next) => next(e))
  on('tool.run', { tool: 'Bash' }, async (_$, e) => {
    command = e.command
    if (over.isBackground !== true) await running
    return { result: { stdout: 'out', stderr: '', interrupted: false, ...(over.isBackground === true ? { backgroundTaskId: 'b1' } : {}) } as never, text: 'out' }
  })
  on('process.run', (_$, e) => {
    const [program = ''] = e.argv
    if (program !== '/bin/ps' && program !== '/usr/bin/nettop') return { value: { exitCode: 0, stdout: '', stderr: '' } as never }
    host.runs.push(program)
    if (host.isBroken) throw new Error('refused')
    if (program === '/usr/bin/nettop') return { value: { exitCode: 0, stdout: host.flows, stderr: '' } as never }
    const isMarked = e.argv.includes('-A') && e.argv.at(-1) !== 'pid=,ppid='
    const table = isMarked
      ? ['100 1 ttys001 claude', `101 100 ttys001 ${e.argv.join(' ')}`]
      : ['100 1 claude', ...(host.tree === '' ? [] : [`200 100 /bin/zsh -c eval '${command}'`, host.tree])]
    return { value: { exitCode: 0, stdout: table.join('\n'), stderr: '' } as never }
  })
  return host
}

const openTab = async ($: $) => {
  const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: PROPS })
  await ui.press({ key: 'tab-net' })
  return ui
}
const textOf = async (ui: Awaited<ReturnType<typeof openTab>>): Promise<string> => JSON.stringify(await ui.drawn())

describe('watching what a command connects to', () => {
  test('a script’s calls get rows of their own: outside by port, here by service', async ($, on) => {
    const host = mac(on)
    host.tree = '201 200 node /repo/sync.mjs'
    host.flows = 'node.201,0,0,\ntcp4 10.0.0.9:5001<->104.16.2.34:443,2000,18,\ntcp4 10.0.0.9:5002<->104.16.2.35:443,3000,18,\ntcp6 ::1.5003<->::1.5432,20,30,'
    const ui = await openTab($)
    const ran = $.tool.call({ tool: 'Bash', command: 'npm run sync' })
    await host.clock.advance(300)
    host.release()
    expect((await ran).text).toBe('out')
    await host.clock.advance(300)
    const list = await textOf(ui)
    for (const part of ['all 3', 'npm run sync', 'TCP', '104.16.2.34:443', 'node sync.mjs · 2 addresses', '5.0k', 'local :5432']) expect(list).toContain(part)
    expect(list).not.toContain('running')
    await ui.press({ key: 'net-up' })
    await ui.press({ key: 'net-open' })
    const open = await textOf(ui)
    for (const part of ['104.16.2.35:443', '5.0k in, 36B out', 'not shown by the command']) expect(open).toContain(part)
    await ui.unmount()
  })

  test('a listed call gains its connections instead of a second row', async ($, on) => {
    const host = mac(on)
    host.tree = '201 200 npm install zod\n202 201 node worker.js'
    host.flows = 'node.202,0,0,\ntcp4 10.0.0.9:5001<->104.16.2.34:443,2000,18,'
    const ui = await openTab($)
    const ran = $.tool.call({ tool: 'Bash', command: 'npm install zod' })
    await host.clock.advance(300)
    host.release()
    await ran
    await host.clock.advance(300)
    const list = await textOf(ui)
    for (const part of ['all 1', 'NPM', 'npm registry', 'install zod', 'ok']) expect(list).toContain(part)
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('connected to: 104.16.2.34:443')
    await ui.unmount()
  })

  test('a server left in the background is followed until it ends', async ($, on) => {
    const host = mac(on, { isBackground: true })
    host.tree = '201 200 node server.js'
    const ui = await openTab($)
    await $.tool.call({ tool: 'Bash', command: 'npm run dev' })
    await host.clock.advance(1_000)
    host.flows = 'node.201,0,0,\ntcp4 10.0.0.9:5001<->93.184.216.34:443,2000,18,'
    await host.clock.advance(1_000)
    expect(await textOf(ui)).toContain('1 running')
    host.tree = ''
    await host.clock.advance(1_000)
    expect(await textOf(ui)).not.toContain('1 running')
    const looks = host.runs.length
    await host.clock.advance(60_000)
    expect(host.runs).toHaveLength(looks)
    await ui.unmount()
  })

  test('a quick command is never looked at, nor any on another system', async ($, on) => {
    const host = mac(on, { platform: 'linux' })
    const ui = await openTab($)
    host.release()
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await host.clock.advance(5_000)
    expect(host.runs).toEqual([])
    await ui.unmount()
  })

  test('on another system a long command runs unwatched', async ($, on) => {
    const host = mac(on, { platform: 'linux' })
    const ran = $.tool.call({ tool: 'Bash', command: 'npm test' })
    await host.clock.advance(5_000)
    host.release()
    expect((await ran).text).toBe('out')
    expect(host.runs).toEqual([])
  })

  test('when looking fails the command still ends as it should, and looking stops', async ($, on) => {
    const host = mac(on)
    host.isBroken = true
    const ran = $.tool.call({ tool: 'Bash', command: 'npm test' })
    await host.clock.advance(5_000)
    host.release()
    expect((await ran).text).toBe('out')
    expect(host.runs).toHaveLength(3)
  })

  test('tests run after an install are not the registry’s', async ($, on) => {
    const host = mac(on)
    host.tree = '201 200 npm test\n202 201 node /repo/node_modules/.bin/jest'
    host.flows = 'node.202,0,0,\ntcp4 10.0.0.9:5001<->93.184.216.34:443,2000,18,'
    const ui = await openTab($)
    const ran = $.tool.call({ tool: 'Bash', command: 'npm ci && npm test' })
    await host.clock.advance(300)
    host.release()
    await ran
    await host.clock.advance(300)
    const list = await textOf(ui)
    for (const part of ['all 2', 'npm registry', '93.184.216.34:443', 'node jest']) expect(list).toContain(part)
    await ui.unmount()
  })

  test('one failed look does not end the watch', async ($, on) => {
    const host = mac(on)
    host.tree = '201 200 node a.js'
    host.flows = 'node.201,0,0,\ntcp4 10.0.0.9:5001<->93.184.216.34:443,2000,18,'
    const ui = await openTab($)
    host.isBroken = true
    const ran = $.tool.call({ tool: 'Bash', command: 'npm test' })
    await host.clock.advance(100)
    host.isBroken = false
    await host.clock.advance(2_000)
    host.release()
    await ran
    expect(await textOf(ui)).toContain('93.184.216.34:443')
    await ui.unmount()
  })

  test('w stops it, and says so', async ($, on) => {
    const host = mac(on)
    host.tree = '201 200 node a.js'
    const ui = await openTab($)
    await ui.press({ key: 'net-watch' })
    expect(await textOf(ui)).toContain('not watching connections')
    const ran = $.tool.call({ tool: 'Bash', command: 'npm test' })
    await host.clock.advance(2_000)
    host.release()
    await ran
    expect(host.runs).toEqual([])
    await ui.unmount()
  })

  test('/clear ends a watch, and nothing it sees later is listed', async ($, on) => {
    const host = mac(on, { isBackground: true })
    host.tree = '201 200 node a.js'
    const ui = await openTab($)
    await $.tool.call({ tool: 'Bash', command: 'npm run dev' })
    await host.clock.advance(300)
    await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } })
    host.flows = 'node.201,0,0,\ntcp4 10.0.0.9:5001<->93.184.216.34:443,2000,18,'
    await host.clock.advance(5_000)
    expect(await textOf(ui)).toContain('No calls yet')
    await ui.unmount()
  })
})
