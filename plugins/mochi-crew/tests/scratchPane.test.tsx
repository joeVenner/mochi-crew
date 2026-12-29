import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type $ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const PROPS = { title: 'Mochi', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as const
const DUMMY_KEY = 'sk-test-1234567890abcdefghijklmnop'
const ROOT = '/tmp/session/scratchpad'

type Node = { kind?: 'file' | 'dir' | 'other'; content?: string; size?: number; mtimeMs?: number; isLink?: boolean; realPath?: string }
type Machine = {
  readonly files: Map<string, Node>
  readonly lists: string[]
  readonly reads: string[]
  readonly runs: (readonly string[])[]
  readonly toasts: string[]
  readonly clock: ReturnType<typeof mock.clock>
  scratchpadDir: string | undefined
  isBroken: boolean
  exitCode: number
}

const plain = (path: string): string => path.replace(/^\/private(?=\/(?:tmp|var)\/)/, '')

/** The machine beneath: a disk held in a map, resolving `/tmp` the way macOS does. */
const machine = (on: On, files: Readonly<Record<string, Node>> = {}, env: Readonly<Record<string, string>> = {}): Machine => {
  const host: Machine = { files: new Map(Object.entries({ [ROOT]: { kind: 'dir' }, ...files })), lists: [], reads: [], runs: [], toasts: [], clock: mock.clock(on), scratchpadDir: ROOT, isBroken: false, exitCode: 0 }
  mock.store(on)
  const found = (path: string): Node => {
    const node = host.files.get(plain(path))
    if (host.isBroken || node === undefined) throw new Error('ENOENT')
    return node
  }
  on('session.info', () => ({ value: { sessionId: 's', scratchpadDir: host.scratchpadDir } as never }))
  on('env.get', (_$, e) => ({ value: env[e.name] }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    host.toasts.push(e.text)
    return { value: undefined }
  })
  on('fs.stat', (_$, e) => {
    const node = found(e.path)
    const realPath = node.realPath ?? (e.path.startsWith('/tmp/') ? `/private${e.path}` : e.path)
    return { value: { kind: node.kind ?? 'file', size: node.size ?? node.content?.length ?? 0, mtimeMs: node.mtimeMs ?? 0, isLink: node.isLink ?? false, realPath } as never }
  })
  on('fs.list', (_$, e) => {
    host.lists.push(e.path ?? '')
    const folder = plain(e.path ?? '')
    found(folder)
    const value = [...host.files].filter(([path]) => path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes('/'))
      .map(([path, node]) => ({ name: path.slice(folder.length + 1), kind: node.isLink ? 'other' : node.kind ?? 'file', size: node.size ?? node.content?.length ?? 0, mtimeMs: node.kind === 'dir' ? 0 : node.mtimeMs ?? 0, isLink: node.isLink ?? false }))
    return { value: value as never }
  })
  on('fs.read', (_$, e) => {
    host.reads.push(e.path)
    return { value: (found(e.path).content ?? '') as never }
  })
  on('process.run', (_$, e) => {
    if (e.argv[0] !== 'git') host.runs.push([...e.argv])
    return { value: { exitCode: host.exitCode, stdout: '', stderr: '' } as never }
  })
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('tool.call', (_$, e, next) => next(e))
  on('tool.run', () => ({ result: { stdout: 'out', stderr: '', interrupted: false } as never, text: 'out' }))
  return host
}

const mountPane = ($: $, surface: 'terminal' | 'desktop' = 'terminal') => $.ui.mount({ plugin: 'mochi-crew', surface, ...PANE, props: PROPS })
type Ui = Awaited<ReturnType<typeof mountPane>>

/** Every text drawn, one line per outermost Text. */
const screen = async (ui: Ui): Promise<string> => {
  const flat = (node: unknown): string => {
    if (typeof node === 'string') return node
    if (Array.isArray(node)) return node.map(flat).join('')
    if (node === null || typeof node !== 'object') return ''
    const { type, children, props } = node as { type?: unknown; children?: unknown; props?: { children?: unknown } }
    const inner = flat(children ?? props?.children)
    return type === 'Text' ? inner : `\n${inner}\n`
  }
  const lines = (node: unknown): string => {
    if (Array.isArray(node)) return node.map(lines).join('')
    if (node === null || typeof node !== 'object') return ''
    const { type, children, props } = node as { type?: unknown; children?: unknown; props?: { children?: unknown } }
    return type === 'Text' ? `${flat(node)}\n` : lines(children ?? props?.children)
  }
  return lines(await ui.drawn())
}

/** Lets reads off the drawing's path finish, then gives the screen. */
const settled = async (host: Machine, ui: Ui): Promise<string> => {
  for (let turn = 0; turn < 3; turn += 1) {
    await screen(ui)
    await host.clock.advance(3000)
  }
  return screen(ui)
}

const openTab = async ($: $, host: Machine, surface: 'terminal' | 'desktop' = 'terminal'): Promise<Ui> => {
  const ui = await mountPane($, surface)
  await ui.press({ key: 'tab-scratch' })
  await settled(host, ui)
  return ui
}

const rowOf = (shown: string, name: string): string | undefined => shown.split('\n').find(line => line.includes(name))
const bash = ($: $, command: string, agentId?: string) => $.tool.call({ tool: 'Bash', command, ...(agentId === undefined ? {} : { agentId }) } as never)
const press = async (host: Machine, ui: Ui, key: string): Promise<string> => {
  await ui.press({ key })
  return settled(host, ui)
}

describe('the scratch tab', () => {
  test('the scratchpad is listed when the tab opens, and on no other tab', async ($, on) => {
    const host = machine(on, { [`${ROOT}/pr.md`]: { content: 'hello' } })
    const ui = await mountPane($)
    for (const tab of ['tab-now', 'tab-stats', 'tab-mochi', 'tab-net']) await press(host, ui, tab)
    await bash($, 'ls /tmp/a')
    await settled(host, ui)
    expect(host.lists).toEqual([])
    const shown = await press(host, ui, 'tab-scratch')
    expect(host.lists).toContain(ROOT)
    expect(shown).toContain('1 here · 5B in files')
    expect(rowOf(shown, 'pr.md')).toBeDefined()
    await ui.press({ key: 'tab-mochi' })
    const before = host.lists.length
    await settled(host, ui)
    expect(host.lists).toHaveLength(before)
    await ui.unmount()
  })

  test('a folder opens and closes, by key and by its row', async ($, on) => {
    const host = machine(on, { [`${ROOT}/probe`]: { kind: 'dir', mtimeMs: 9 }, [`${ROOT}/probe/run.ts`]: { content: 'x' } })
    const ui = await openTab($, host)
    expect(await screen(ui)).not.toContain('run.ts')
    expect(await press(host, ui, 'scratch-preview')).toContain('run.ts')
    expect(await press(host, ui, 'scratch-preview')).not.toContain('run.ts')
    expect(await press(host, ui, `scratch-${ROOT}/probe`)).toContain('run.ts')
    await ui.unmount()
  })

  test('a preview pages, and hides a secret', async ($, on) => {
    const content = [`API_KEY=${DUMMY_KEY}`, ...Array.from({ length: 200 }, (_, i) => `row-${i + 1}`)].join('\n')
    const host = machine(on, { [`${ROOT}/notes.txt`]: { content } })
    const ui = await openTab($, host)
    const first = await press(host, ui, 'scratch-preview')
    expect(first).toContain('API_KEY=')
    expect(first).not.toContain(DUMMY_KEY)
    expect(first).toContain('lines 1–')
    expect(first).not.toContain('row-200')
    const second = await press(host, ui, 'scratch-down')
    expect(second).not.toContain('lines 1–')
    expect(await press(host, ui, 'scratch-up')).toContain('lines 1–')
    for (let page = 0; page < 8; page += 1) await ui.press({ key: 'scratch-down' })
    const last = await settled(host, ui)
    expect(last).toContain('row-200')
    expect(last).toContain('of 201')
    expect(await press(host, ui, 'scratch-preview')).toContain('notes.txt')
    expect(await screen(ui)).not.toContain('row-200')
    await ui.unmount()
  })

  test('a long multibyte file says only its start is shown', async ($, on) => {
    // What a 64 KiB read of three-byte characters gives: far fewer than 65536 characters.
    const host = machine(on, { [`${ROOT}/long.txt`]: { content: '你'.repeat(21_845), size: 200_000 } })
    const ui = await openTab($, host)
    expect(await press(host, ui, 'scratch-preview')).toContain('the start of the file')
    await ui.unmount()
  })

  test('secret-named, binary, linked and outside files are not shown', async ($, on) => {
    const cases: Readonly<Record<string, readonly [Node, string, boolean]>> = {
      '.env': [{ content: 'PRIVATE-CONTENT' }, 'looks like a secret', false],
      'blob.bin': [{ content: 'PRIVATE-CONTENT\0' }, 'Not a text file', true],
      shortcut: [{ content: 'PRIVATE-CONTENT', isLink: true }, 'Only plain files', false],
      escape: [{ content: 'PRIVATE-CONTENT', realPath: '/Users/x/.ssh/config' }, 'leads out of the temp folders', false],
    }
    const host = machine(on, Object.fromEntries(Object.entries(cases).map(([name, [node]]) => [`${ROOT}/${name}`, node])))
    const ui = await openTab($, host)
    for (const [name, [, message, isRead]] of Object.entries(cases)) {
      const before = host.reads.length
      const shown = await press(host, ui, `scratch-${ROOT}/${name}`)
      expect(shown).toContain(message)
      expect(shown).not.toContain('PRIVATE-CONTENT')
      expect(host.reads.length - before).toBe(isRead ? 1 : 0)
      await press(host, ui, 'scratch-preview')
    }
    await ui.unmount()
  })

  test('a folder that leads out of the temp folders is not listed', async ($, on) => {
    const host = machine(on, { [`${ROOT}/out`]: { kind: 'dir', realPath: '/Users/x' }, [`${ROOT}/out/private.txt`]: {} })
    const ui = await openTab($, host)
    expect(await press(host, ui, 'scratch-preview')).not.toContain('private.txt')
    expect(host.lists).not.toContain(`${ROOT}/out`)
    await ui.unmount()
  })

  test('a path Bash names is listed with who used it, then gone once deleted', async ($, on) => {
    const host = machine(on, { '/tmp/export.csv': { content: 'a,b' }, '/tmp/agent.log': { content: 'x' } })
    on('agent.spawn', () => ({ model: 'haiku', agentId: 'w1' }))
    on('agent.list', () => ({ value: [{ id: 'w1', type: 'test-engineer', description: 'run tests', status: 'running' }] as never }))
    const ui = await openTab($, host)
    await $.agent.spawn({ tool_use_id: 'toolu_test_1', prompt: 'x', subagentType: 'test-engineer', description: 'run tests', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: false, fork: false })
    await bash($, 'cat /private/tmp/export.csv')
    await bash($, 'tail /tmp/agent.log', 'w1')
    const listed = await settled(host, ui)
    expect(listed).toContain('also used')
    expect(listed).toContain('2 elsewhere')
    expect(rowOf(listed, '/tmp/export.csv')).toContain('claude')
    expect(rowOf(listed, '/tmp/agent.log')).toContain('test-engin')
    host.files.delete('/tmp/export.csv')
    await bash($, 'rm /tmp/export.csv')
    expect(rowOf(await settled(host, ui), '/tmp/export.csv')).toContain('gone')
    expect(await press(host, ui, 'scratch-preview')).toContain('It is gone')
    expect(host.reads).toEqual([])
    await ui.unmount()
  })

  test('a path never seen on disk is not listed', async ($, on) => {
    const host = machine(on)
    const ui = await openTab($, host)
    await bash($, 'echo would write to /tmp/never.txt')
    const shown = await settled(host, ui)
    expect(shown).not.toContain('never.txt')
    expect(shown).not.toContain('also used')
    await ui.unmount()
  })

  test('a file written by Write is listed under its whole name, spaces and all', async ($, on) => {
    const host = machine(on, { '/tmp/my report.txt': { content: 'r' } })
    const ui = await openTab($, host)
    await $.tool.call({ tool: 'Write', file_path: '/tmp/my report.txt', content: 'r' })
    expect(await settled(host, ui)).toContain('/tmp/my report.txt')
    await ui.unmount()
  })

  test('Read and Edit paths are listed too', async ($, on) => {
    const host = machine(on, { '/tmp/r.txt': {}, '/tmp/e.txt': {} })
    const ui = await openTab($, host)
    await $.tool.call({ tool: 'Read', file_path: '/tmp/r.txt' })
    await $.tool.call({ tool: 'Edit', file_path: '/tmp/e.txt', old_string: 'a', new_string: 'b' })
    const shown = await settled(host, ui)
    for (const path of ['/tmp/r.txt', '/tmp/e.txt']) expect(shown).toContain(path)
    await ui.unmount()
  })

  test('o opens a file in an editor by argv', async ($, on) => {
    const host = machine(on, { [`${ROOT}/a; rm -rf x.ts`]: {} }, { VISUAL: 'cursor --wait' })
    const ui = await openTab($, host)
    await press(host, ui, 'scratch-open')
    expect(host.runs).toEqual([['cursor', '-g', `/private${ROOT}/a; rm -rf x.ts`]])
    expect(host.toasts.join(' ')).toContain('Opened')
    await ui.unmount()
  })

  test('o on a folder only reveals it, even when that fails', async ($, on) => {
    const host = machine(on, { [`${ROOT}/Tool.app`]: { kind: 'dir' } })
    host.exitCode = 1
    const ui = await openTab($, host)
    await press(host, ui, 'scratch-open')
    expect(host.runs).toEqual([['open', '-R', `/private${ROOT}/Tool.app`]])
    expect(host.toasts.join(' ')).toContain('Could not open Finder')
    await ui.unmount()
  })

  test('o runs nothing for a file that leads out of the temp folders', async ($, on) => {
    const host = machine(on, { [`${ROOT}/escape`]: { realPath: '/Applications/x.app' } })
    const ui = await openTab($, host)
    await press(host, ui, 'scratch-open')
    expect(host.runs).toEqual([])
    expect(host.toasts.join(' ')).toContain('leads out')
    await ui.unmount()
  })

  test('the desktop app has no o', async ($, on) => {
    const host = machine(on, { [`${ROOT}/a`]: {} })
    const ui = await openTab($, host, 'desktop')
    expect(await ui.find({ key: 'scratch-preview' } as never)).toBeDefined()
    expect(await ui.find({ key: 'scratch-open' } as never)).toBeUndefined()
    await ui.unmount()
  })

  test('a session without a scratchpad says so, and still lists what was used', async ($, on) => {
    const host = machine(on, { '/tmp/a.txt': {} })
    host.scratchpadDir = undefined
    const ui = await openTab($, host)
    expect(await screen(ui)).toContain('no scratchpad in this session')
    await press(host, ui, 'scratch-preview')
    await bash($, 'ls /tmp/a.txt')
    expect(await settled(host, ui)).toContain('/tmp/a.txt')
    expect(host.lists).toEqual([])
    await ui.unmount()
  })

  test('a failing disk leaves the tab drawn and the tools running', async ($, on) => {
    const host = machine(on, { [`${ROOT}/a.txt`]: {} })
    const ui = await openTab($, host)
    host.isBroken = true
    const ran = await bash($, 'ls /tmp/a.txt')
    expect(ran.text).toBe('out')
    expect(await settled(host, ui)).toContain('empty')
    for (const key of ['scratch-down', 'scratch-preview', 'scratch-open']) await press(host, ui, key)
    expect(await screen(ui)).toContain('scratch')
    await ui.unmount()
  })

  test('session.end clears paths, open folders and the preview', async ($, on) => {
    const host = machine(on, { [`${ROOT}/probe`]: { kind: 'dir' }, [`${ROOT}/probe/run.ts`]: { content: 'inside-run' }, '/tmp/a.txt': {} })
    const ui = await openTab($, host)
    await bash($, 'ls /tmp/a.txt')
    await settled(host, ui)
    await press(host, ui, `scratch-${ROOT}/probe`)
    expect(await press(host, ui, `scratch-${ROOT}/probe/run.ts`)).toContain('inside-run')
    await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } })
    const shown = await settled(host, ui)
    expect(shown).not.toContain('inside-run')
    expect(shown).not.toContain('run.ts')
    expect(shown).not.toContain('/tmp/a.txt')
    expect(shown).toContain('probe/')
    await ui.unmount()
  })

  test('a call keeps its own result, or its own failure', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    let runs = 0
    const failure = { result: undefined as never, isError: true as const, text: 'Exit code 1\ncat: /tmp/x: nope' }
    on('tool.call', { tool: 'Bash' }, (_$, e, next) => next(e))
    on('tool.run', { tool: 'Bash' }, () => {
      runs += 1
      return failure
    })
    on('fs.stat', () => { throw new Error('refused') })
    on('ui.toast', () => ({ value: undefined }))
    on('ui.log', () => ({ value: undefined }))
    const ran = await bash($, 'cat /tmp/x')
    expect([ran.isError, ran.text, runs]).toEqual([true, failure.text, 1])
  })
})

describe('review findings', () => {
  const open = async ($: $): Promise<Ui> => {
    const ui = await mountPane($)
    await ui.press({ key: 'tab-scratch' })
    return ui
  }

  test('a file nobody named shows within seconds while the tab is open, and no other tab reads the disk', async ($, on) => {
    const host = machine(on)
    const ui = await open($)
    await settled(host, ui)
    host.files.set(`${ROOT}/late.txt`, { content: 'x', mtimeMs: 1 })
    await host.clock.advance(3_000)
    expect(await settled(host, ui)).toContain('late.txt')
    await ui.press({ key: 'tab-stats' })
    await host.clock.advance(3_000)
    const before = host.lists.length
    await host.clock.advance(30_000)
    expect(host.lists.length).toBe(before)
    await ui.unmount()
  })

  test('a file under a folder that links out of the temp folders is not listed', async ($, on) => {
    const host = machine(on, { '/tmp/link/config': { content: 'x', size: 77, realPath: '/Users/x/.aws/config' } })
    const ui = await open($)
    await $.tool.call({ tool: 'Bash', command: 'cat /tmp/link/config' })
    expect(await settled(host, ui)).not.toContain('/tmp/link/config')
    await ui.unmount()
  })

  for (const at of [64 * 1024 - 20, 65 * 1024 - 20]) {
    test(`a token cut through near the end of a long preview never shows in part (${at})`, async ($, on) => {
      const token = `ghp_${'Dummy1'.repeat(6)}`
      const host = machine(on, { [`${ROOT}/big.log`]: { content: `${'x '.repeat(at / 2)}${token}`.slice(0, 65 * 1024), size: 300_000, mtimeMs: 1 } })
      const ui = await open($)
      await settled(host, ui)
      await ui.press({ key: 'scratch-preview' })
      let seen = ''
      for (let page = 0; page < 20; page += 1) {
        seen += await screen(ui)
        await ui.press({ key: 'scratch-down' })
      }
      expect(seen).toContain('the start of the file')
      expect(seen).not.toContain('ghp_')
      await ui.unmount()
    })
  }
})
