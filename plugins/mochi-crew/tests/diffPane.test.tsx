import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]
type Mounted = { find: (q: { type: string; text?: string }) => Promise<{ props: Record<string, unknown> } | undefined> }

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const props = (bodyRows = 60) => ({ title: 'Mochi', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} } as const)

/** The repository as git answers for it; tests change it as they go. */
type Repo = {
  changed: Record<string, string>
  untracked: Record<string, string>
  /** `--name-status` entries beyond `changed`. */
  extraStatus: string
  links: string[]
  isGitDown: boolean
  isListingDown: boolean
  /** Holds the next `git diff` of a file until released. */
  gate?: Promise<void>
  diffed: string[]
  reads: string[]
}

const DUMMY_KEY = 'sk-test-1234567890abcdefghijklmnop'

const repo = (on: On): Repo => {
  const state: Repo = { changed: {}, untracked: {}, extraStatus: '', links: [], isGitDown: false, isListingDown: false, diffed: [], reads: [] }
  on('session.root', () => ({ value: '/repo' }))
  on('env.get', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', ($, e) => ({ value: { kind: 'file', size: 10, mtimeMs: 0, isLink: state.links.some(path => e.path.endsWith(path)), realPath: e.path } as never }))
  on('fs.read', ($, e) => {
    state.reads.push(e.path)
    const text = state.untracked[e.path.replace('/repo/', '')]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text as never }
  })
  on('process.run', async ($, e) => {
    const { argv } = e
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '' } as never })
    const named = argv.filter(arg => arg.startsWith(':(literal)')).map(arg => arg.slice(':(literal)'.length))
    if (state.isGitDown && argv.includes('diff')) throw new Error('timed out')
    if (argv.includes('rev-parse')) return ok('\n')
    if (state.isListingDown && argv.includes('ls-files')) throw new Error('timed out')
    if (argv.includes('ls-files')) return ok(named.filter(path => path in state.untracked).map(path => `${path}\0`).join(''))
    if (argv.includes('--name-status')) return ok(Object.keys(state.changed).map(path => `M\0${path}\0`).join('') + state.extraStatus)
    if (argv.includes('-U2')) {
      state.diffed.push(...named)
      const { gate } = state
      state.gate = undefined
      await gate
      return ok(named.map(path => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${state.changed[path] ?? ''}\n`).join(''))
    }
    return ok('')
  })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', { tool: 'Edit' }, () => ({ result: {} as never, text: 'done' }))
  return state
}

const edit = (path: string) => ({ tool: 'Edit', file_path: `/repo/${path}`, old_string: 'a', new_string: 'b' } as const)
const change = (text: string): string => `@@ -1,1 +1,1 @@\n-old\n+${text}`
const codeOf = async (ui: Mounted): Promise<string> => String((await ui.find({ type: 'Code' }))?.props.source ?? '')

describe('the diff in the files tab', () => {
  test('d shows the file touched last, n the next one, and d goes back to the tree', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.changed = { 'a.ts': change('from a'), 'b.ts': change('from b') }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await $.tool.call(edit('a.ts'))
    await $.tool.call(edit('b.ts'))
    await ui.press({ key: 'tab-files' })
    expect(state.diffed).toEqual([])
    await ui.press({ key: 'diff' })
    expect(await codeOf(ui)).toContain('+from b')
    expect(await ui.find({ type: 'Text', text: 'file 1 of 2' })).toBeDefined()
    await ui.press({ key: 'diff-next' })
    expect(await codeOf(ui)).toContain('+from a')
    await ui.press({ key: 'diff' })
    expect(await ui.find({ type: 'Code' })).toBeUndefined()
    await ui.unmount()
  })

  test('secret files are never diffed or read, renamed ones included, and secrets in code are masked', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.changed = { '.env': change('TOKEN=1'), 'a.ts': change(`const apiKey = "${DUMMY_KEY}"`) }
    state.extraStatus = 'R100\0.env.local\0config.txt\0'
    state.untracked = { 'secrets.pem': 'x', 'new.ts': `API_KEY=${DUMMY_KEY}\n`, 'link.ts': 'outside' }
    state.links = ['link.ts']
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    for (const path of ['.env', 'config.txt', 'secrets.pem', 'link.ts', 'a.ts', 'new.ts']) await $.tool.call(edit(path))
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    const seen: string[] = []
    for (let press = 0; press < 4; press += 1) {
      seen.push(await codeOf(ui))
      await ui.press({ key: 'diff-next' })
    }
    expect(seen.join('\n')).toContain('••••')
    expect(seen.join('\n')).not.toContain(DUMMY_KEY)
    expect(state.diffed).not.toContain('.env')
    expect(state.diffed).not.toContain('config.txt')
    expect(new Set(state.reads.filter(path => !path.includes('/.')))).toEqual(new Set(['/repo/new.ts']))
    expect(await ui.find({ type: 'Text', text: '3 left out' })).toBeDefined()
    await ui.unmount()
  })

  test('a new file git does not know yet shows whole', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.untracked = { 'src/new.ts': 'one\ntwo\n' }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await $.tool.call(edit('src/new.ts'))
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    expect(await codeOf(ui)).toBe('@@ -0,0 +1,2 @@\n+one\n+two')
    await ui.unmount()
  })

  test('j and k page through a long diff and stop at its ends', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.changed = { 'a.ts': `@@ -0,0 +1,90 @@\n${Array.from({ length: 90 }, (_, i) => `+line ${i}`).join('\n')}` }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props(40) })
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    const first = await codeOf(ui)
    await ui.press({ key: 'diff-up' })
    expect(await codeOf(ui)).toBe(first)
    await ui.press({ key: 'diff-down' })
    expect(await codeOf(ui)).not.toBe(first)
    for (let press = 0; press < 40; press += 1) await ui.press({ key: 'diff-down' })
    expect(await codeOf(ui)).toContain('+line 89')
    await ui.unmount()
  })

  test('an edit refreshes the open diff; a slow read never replaces a later one or reopens a closed diff', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.changed = { 'a.ts': change('first'), 'b.ts': change('from b') }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await $.tool.call(edit('a.ts'))
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    expect(await codeOf(ui)).toContain('+first')
    state.changed['a.ts'] = change('second')
    await $.tool.call(edit('a.ts'))
    expect(await codeOf(ui)).toContain('+second')

    let release = (): void => {}
    state.gate = new Promise(resolve => {
      release = resolve
    })
    const slow = ui.press({ key: 'diff-next' })
    await ui.press({ key: 'diff-next' })
    release()
    await slow
    expect(await codeOf(ui)).toContain('+second')

    state.gate = new Promise(resolve => {
      release = resolve
    })
    const closing = ui.press({ key: 'diff-next' })
    await ui.press({ key: 'diff' })
    release()
    await closing
    expect(await ui.find({ type: 'Code' })).toBeUndefined()
    await ui.unmount()
  })

  test('tabs stay tabs, and other control characters do not reach the screen', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.changed = { 'main.go': change('\t\treturn nil // \u001b[31m') }
    state.untracked = { 'Makefile': 'all:\n\techo hi\n' }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await $.tool.call(edit('Makefile'))
    await $.tool.call(edit('main.go'))
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    expect(await codeOf(ui)).toContain('+\t\treturn nil // ?[31m')
    await ui.press({ key: 'diff-next' })
    expect(await codeOf(ui)).toContain('+\techo hi')
    await ui.unmount()
  })

  test('when git fails the open diff stays, and one that never loaded says so', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.changed = { 'a.ts': change('from a') }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    state.isGitDown = true
    await ui.press({ key: 'tab-files' })
    expect(await codeOf(ui)).toContain('+from a')
    await ui.press({ key: 'diff' })
    await ui.press({ key: 'diff' })
    expect(await ui.find({ type: 'Text', text: 'Git could not read the changes' })).toBeDefined()
    await ui.unmount()
  })

  test('a new file stays open when only the listing of new files fails', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.changed = { 'a.ts': change('from a') }
    state.untracked = { 'new.ts': 'brand new\n' }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await $.tool.call(edit('new.ts'))
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    expect(await codeOf(ui)).toContain('+brand new')
    state.isListingDown = true
    await ui.press({ key: 'tab-files' })
    expect(await codeOf(ui)).toContain('+brand new')
    await ui.unmount()
  })

  test('a new file that may not be read says why', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    state.untracked = { 'link.ts': 'outside' }
    state.links = ['link.ts']
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await $.tool.call(edit('link.ts'))
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    expect(await ui.find({ type: 'Text', text: 'Not shown: over 200 KB' })).toBeDefined()
    await ui.unmount()
  })

  test('quick presses add up, and a page turn never lands in the next file', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    const long = (word: string) => `@@ -0,0 +1,90 @@\n${Array.from({ length: 90 }, (_, i) => `+${word} ${i}`).join('\n')}`
    state.changed = { 'a.ts': long('a'), 'b.ts': long('b') }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props(40) })
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    await Promise.all([ui.press({ key: 'diff-down' }), ui.press({ key: 'diff-down' })])
    expect(await ui.find({ type: 'Text', text: 'page 3 of' })).toBeDefined()
    await Promise.all([ui.press({ key: 'diff-next' }), ui.press({ key: 'diff-down' })])
    expect(await codeOf(ui)).toContain('+b 0')
    await ui.unmount()
  })

  test('a diff left open on another tab costs the tutor no git', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    on('ui.open', () => ({ value: { isPlaced: true } as never }))
    const state = repo(on)
    state.changed = { 'a.ts': change('from a') }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    await ui.press({ key: 'tab-now' })
    const before = state.diffed.length
    await ui.press({ key: 'tutor' })
    expect(state.diffed).toHaveLength(before)
    await ui.unmount()
  })

  test('a restarted session starts on the tree, not on the old diff', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    on('session.start', ($, e) => ({ cwd: e.cwd }))
    on('command.register', ($, e) => ({ value: { command: e.name } }))
    const state = repo(on)
    state.changed = { 'a.ts': change('from a') }
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    expect(await codeOf(ui)).toContain('+from a')
    await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
    await ui.press({ key: 'tab-files' })
    expect(await ui.find({ type: 'Code' })).toBeUndefined()
    await ui.unmount()
  })

  test('no changes, a binary, and a pane too short for code say so', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const state = repo(on)
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props() })
    await ui.press({ key: 'tab-files' })
    await ui.press({ key: 'diff' })
    expect(await ui.find({ type: 'Text', text: 'No changes to show.' })).toBeDefined()
    await ui.press({ key: 'diff' })
    state.changed = { 'cat.png': 'Binary files a/cat.png and b/cat.png differ' }
    await ui.press({ key: 'diff' })
    expect(await ui.find({ type: 'Text', text: 'No text to show' })).toBeDefined()
    await ui.unmount()
    const short = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props(6) })
    expect(await short.find({ type: 'Text', text: 'cat.png' })).toBeDefined()
    await short.unmount()
  })
})
