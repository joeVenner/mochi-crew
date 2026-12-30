import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type $ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const PROPS = { title: 'Mochi', isFocused: true, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as const
const CHANGELOG = '# Changelog\n\n## 2.1.12\n\n- Added `/later`\n\n## 2.1.11\n\n- Added `/code-review --stack` to review a stack\n- Fixed a crash\n- [VSCode] Added a button\n\n## 2.1.10\n\n- Changed the default effort\n\n## 2.1.9\n\n- Added an old thing\n'
const DOCS = '# Search results\n\n## Review a stack\n\nSource: https://code.claude.com/docs/en/code-review#stack\n\nIt reviews each branch.\n'

type Host = {
  readonly clock: ReturnType<typeof mock.clock>
  readonly fetched: string[]
  readonly asked: string[]
  readonly toasts: string[]
  readonly filled: string[]
  readonly reads: string[]
  readonly saved: Map<string, unknown>
  file: string | null
  draft: string
  answer: string | null
  isOffline: boolean
  isBroken: boolean
  commands: readonly string[]
}

const machine = (on: On, seen?: string): Host => {
  const host: Host = { clock: mock.clock(on), fetched: [], asked: [], toasts: [], filled: [], reads: [], saved: new Map(seen === undefined ? [] : [['newsSeen', seen]]), file: CHANGELOG, draft: '', answer: '**What it is:** a review of a stack.', isOffline: false, isBroken: false, commands: ['code-review'] }
  on('store.get', (_$, e) => ({ value: host.saved.get(e.key) }))
  on('store.set', (_$, e) => {
    host.saved.set(e.key, e.value)
    return { value: undefined }
  })
  on('session.version', () => ({ value: { version: '2.1.11', base: '2.1.11' } as never }))
  on('session.info', () => ({ value: { sessionId: 's', platform: 'macos' } as never }))
  on('env.get', (_$, e) => {
    if (host.isBroken) throw new Error('no environment')
    return { value: e.name === 'HOME' ? '/home/me' : undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    host.toasts.push(e.text)
    return { value: undefined }
  })
  on('fs.read', (_$, e) => {
    host.reads.push(e.path)
    if (host.file === null) throw new Error('ENOENT')
    return { value: host.file as never }
  })
  on('http.fetch', (_$, e) => {
    host.fetched.push(e.url)
    if (host.isOffline) throw new Error('offline')
    return { value: { status: 200, ok: true, headers: {}, text: e.url.includes('github') ? CHANGELOG : DOCS } as never }
  })
  on('model.complete', (_$, e) => {
    host.asked.push(JSON.stringify(e))
    return { value: (host.answer === null ? { isAnswered: false, reason: 'empty-reply', usage: {} } : { isAnswered: true, text: host.answer, usage: {} }) as never }
  })
  on('command.list', () => ({ value: host.commands.map(name => ({ name, description: '', source: 'builtin' })) as never }))
  on('prompt.read', () => ({ value: { text: host.draft, cursor: 0 } as never }))
  on('prompt.fill', (_$, e) => {
    host.filled.push(e.text)
    return { isFilled: true } as never
  })
  return host
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve()
}
const openTab = async ($: $) => {
  const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: PROPS })
  await ui.press({ key: 'tab-news' })
  await settle()
  return ui
}
type Ui = Awaited<ReturnType<typeof openTab>>
const textOf = async (ui: Ui): Promise<string> => (await ui.findAll({ type: 'Text' })).map(node => node.text).join('\n')
const press = async (ui: Ui, key: string): Promise<string> => {
  await ui.press({ key })
  await settle()
  return textOf(ui)
}

describe('the news tab', () => {
  test('lists what is unread for this setup from the copy on disk, and sends nothing', async ($, on) => {
    const host = machine(on, '2.1.9')
    const ui = await openTab($)
    const list = await textOf(ui)
    for (const part of ['2.1.10 → 2.1.11', '2 highlights', '2 not shown', '/code-review --stack to review a stack', 'The default effort']) expect(list).toContain(part)
    for (const part of ['/later', 'an old thing', 'button', 'crash']) expect(list).not.toContain(part)
    expect(host.reads).toEqual(['/home/me/.claude/cache/changelog.md'])
    expect([host.fetched, host.asked]).toEqual([[], []])
    expect(await press(ui, 'news-filter')).toContain('A crash')
    expect(await press(ui, 'news-earlier')).toContain('2.1.9 → 2.1.11')
    await ui.unmount()
  })

  test('o opens a change with its docs, e explains it once, and o goes back', async ($, on) => {
    const host = machine(on, '2.1.9')
    const ui = await openTab($)
    const opened = await press(ui, 'news-open')
    for (const part of ['new in 2.1.11', 'It reviews each branch.', 'https://code.claude.com/docs/en/code-review#stack']) expect(opened).toContain(part)
    expect(host.asked).toEqual([])
    const explained = await press(ui, 'news-explain')
    expect(explained).toContain('What it is: a review of a stack.')
    expect(host.asked).toHaveLength(1)
    expect(host.asked[0]).toContain('It reviews each branch.')
    await press(ui, 'news-explain')
    expect([host.asked.length, host.fetched.length]).toEqual([1, 1])
    expect(await press(ui, 'news-open')).toContain('2 highlights')
    await ui.unmount()
  })

  test('s sums the list up; a failed call says so and may be asked again', async ($, on) => {
    const host = machine(on, '2.1.9')
    host.answer = null
    const ui = await openTab($)
    expect(await press(ui, 'news-summary')).toContain('gave no answer')
    // Its own key is still there to ask again.
    host.answer = 'Stacks: review them all. (2.1.11)'
    expect(await press(ui, 'news-summary')).toContain('Stacks: review them all.')
    expect(host.asked).toHaveLength(2)
    expect(host.fetched).toEqual([])
    await ui.unmount()
  })

  test('an explanation made without the docs may be asked for again once they are back', async ($, on) => {
    const host = machine(on, '2.1.9')
    host.isOffline = true
    const ui = await openTab($)
    await press(ui, 'news-explain')
    host.isOffline = false
    await press(ui, 'news-explain')
    await press(ui, 'news-explain')
    expect(host.asked.map(one => one.includes('It reviews each branch.'))).toEqual([false, true])
    await ui.unmount()
  })

  test('t fills an empty prompt only, and only with a command there is', async ($, on) => {
    const host = machine(on, '2.1.9')
    const ui = await openTab($)
    host.draft = 'half a thought'
    await press(ui, 'news-try')
    expect(host.filled).toEqual([])
    host.draft = ''
    host.commands = []
    await press(ui, 'news-try')
    expect(host.filled).toEqual([])
    host.commands = ['code-review']
    await press(ui, 'news-try')
    expect(host.filled).toEqual(['/code-review --stack'])
    expect(host.toasts).toHaveLength(3)
    // The next one has no command, so there is no key for it.
    await press(ui, 'news-down')
    expect((await ui.findAll({ type: 'Button' })).some(button => button.key === 'news-try')).toBe(false)
    await ui.unmount()
  })

  test('r marks up to this version as read, and saves only that', async ($, on) => {
    const host = machine(on, '2.1.9')
    const ui = await openTab($)
    expect(await press(ui, 'news-read')).toContain('You have read everything up to 2.1.11')
    expect(host.toasts[0]).toContain('Read up to 2.1.11')
    expect(host.saved.get('newsSeen')).toBe('2.1.11')
    expect(await press(ui, 'news-earlier')).toContain('/code-review --stack')
    await ui.unmount()
  })

  test('without a copy on disk g gets one, and offline it says so', async ($, on) => {
    const host = machine(on)
    host.file = null
    host.isOffline = true
    const ui = await openTab($)
    expect(await textOf(ui)).toContain('Press g to get it from GitHub')
    expect(await press(ui, 'news-get')).toContain('Press g to get it from GitHub')
    expect(host.toasts[0]).toContain('Could not get the changelog')
    host.isOffline = false
    expect(await press(ui, 'news-get')).toContain('/code-review --stack')
    await ui.unmount()
  })

  test('a read that fails while the tab is still drawing is shown all the same', async ($, on) => {
    const host = machine(on)
    host.isBroken = true
    const ui = await openTab($)
    await host.clock.advance(200)
    expect(await textOf(ui)).toContain('Press g to get it from GitHub')
    await ui.unmount()
  })

  test('a changelog saved later is found without a key', async ($, on) => {
    const host = machine(on)
    host.file = null
    const ui = await openTab($)
    host.file = CHANGELOG
    await host.clock.advance(20_000)
    await ui.press({ key: 'tab-net' })
    await ui.press({ key: 'tab-news' })
    await settle()
    expect(await textOf(ui)).toContain('/code-review --stack')
    await ui.unmount()
  })

  test('a copy older than this version offers a newer one', async ($, on) => {
    const host = machine(on)
    host.file = '## 2.1.10\n\n- Added a thing\n'
    const ui = await openTab($)
    expect(await textOf(ui)).toContain('This copy stops before 2.1.11')
    expect(await press(ui, 'news-get')).not.toContain('This copy stops')
    await ui.unmount()
  })

  test('docs that cannot be reached leave the entry readable, and control characters never draw', async ($, on) => {
    const host = machine(on)
    host.file = '## 2.1.11\n\n- Added \u001b[31mred\u202e text\n'
    host.isOffline = true
    const ui = await openTab($)
    const opened = await press(ui, 'news-open')
    expect(opened).toContain('The docs could not be reached')
    expect(/[\u001b\u202e]/.test(opened)).toBe(false)
    await ui.unmount()
  })
})
