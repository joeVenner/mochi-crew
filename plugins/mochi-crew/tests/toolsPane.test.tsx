import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type $ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const PROPS = { title: 'Mochi', isFocused: true, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as const
const FILE = '/work/.claude/settings.local.json'

type Plugin = { readonly id: string; readonly scope: string; enabled: boolean }
type Host = {
  readonly clock: ReturnType<typeof mock.clock>
  readonly commands: string[]
  readonly ran: string[]
  readonly toasts: string[]
  readonly servers: { name: string; scope: string; state: string }[]
  readonly plugins: Plugin[]
  readonly files: Map<string, string>
  readonly links: Set<string>
  readonly saved: Map<string, unknown>
  user: Record<string, string>
  /** Settled when Claude is done; a command run before waits for it. */
  idle: Promise<void>
  isDeaf: boolean
  isOverruled: boolean
  isRaced: boolean
  isListBroken: boolean
  lists: number
}

const machine = (on: On): Host => {
  const host: Host = {
    clock: mock.clock(on), commands: [], ran: [], toasts: [], files: new Map(), links: new Set(), saved: new Map(), user: {}, idle: Promise.resolve(), isDeaf: false, isOverruled: false, isRaced: false, isListBroken: false, lists: 0,
    servers: [{ name: 'claude.ai Slack', scope: 'claudeai', state: 'connected' }, { name: 'broken one', scope: 'user', state: 'failed' }, { name: 'zeta', scope: 'user', state: 'connected' }],
    plugins: [{ id: 'mochi-crew@mochi-crew', scope: 'user', enabled: true }, { id: 'team@market', scope: 'project', enabled: true }],
  }
  clock = host.clock
  const local = (): Record<string, string> => {
    const text = host.files.get(FILE) ?? '{}'
    return text.includes('//') ? {} : (JSON.parse(text) as { skillOverrides?: Record<string, string> }).skillOverrides ?? {}
  }
  on('store.get', (_$, e) => ({ value: host.saved.get(e.key) }))
  on('store.set', (_$, e) => {
    host.saved.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    host.toasts.push(e.text)
    return { value: undefined }
  })
  on('state.get', { plugin: 'engine', key: 'servers' }, () => ({ value: { value: host.servers.map(one => ({ ...one })), version: 1 } }) as never)
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: host.plugins.map(({ id }) => ({ name: id.split('@')[0], scope: 'user', state: 'enabled' })), version: 1 } }) as never)
  on('session.root', () => ({ value: '/work' }))
  on('session.usage', () => {
    const merged = { ...host.user, ...local() }
    const skills = [{ name: 'mine', source: 'userSettings', tokens: 12 }, { name: 'docs:look', source: 'plugin', pluginName: 'docs', tokens: 4 }].filter(({ name }) => merged[name] !== 'off')
    return { value: { startedAt: 0, rateLimits: [], context: { breakdown: { skills: { skillFrontmatter: skills }, mcpTools: [{ serverName: 'claude.ai Slack' }] } } } as never }
  })
  on('settings.read', (_$, e) => {
    const source = (e as { source?: string }).source
    return { value: { skillOverrides: source === 'user' ? host.user : source === 'project' ? {} : { ...host.user, ...local() } } as never }
  })
  on('command.list', () => ({ value: [{ name: 'mine', description: 'My own skill', source: 'user' }] as never }))
  on('command.run', async (_$, e) => {
    await host.idle
    host.commands.push(`${e.command} ${e.args ?? ''}`.trim())
    const [verb, ...name] = (e.args ?? '').split(' ')
    const found = host.servers.find(one => one.name === name.join(' '))
    if (e.command === 'mcp' && found !== undefined && !host.isDeaf) found.state = verb === 'disable' ? 'disabled' : 'connected'
    return {} as never
  })
  on('process.run', (_$, e) => {
    const argv = [...e.argv]
    if (argv[0] !== 'claude') return { value: { exitCode: 1, stdout: '', stderr: '' } as never }
    if (argv[2] === 'list') host.lists += 1
    if (argv[2] === 'list') return { value: { exitCode: host.isListBroken ? 1 : 0, stdout: JSON.stringify(host.plugins), stderr: '' } as never }
    host.ran.push(argv.join(' '))
    const found = host.plugins.find(({ id }) => id === argv[3])
    if (found !== undefined && !host.isOverruled) found.enabled = argv[2] === 'enable'
    return { value: { exitCode: found === undefined ? 1 : 0, stdout: '', stderr: '' } as never }
  })
  on('fs.exists', (_$, e) => ({ value: host.files.has(e.path) || host.links.has(e.path) }))
  on('fs.stat', (_$, e) => ({ value: { kind: 'file', size: 1, mtimeMs: 1, isLink: host.links.has(e.path), version: 7 } as never }))
  on('fs.read', (_$, e) => {
    const text = host.files.get(e.path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text as never }
  })
  on('fs.write', (_$, e) => {
    const { path, text, ifVersion } = e as unknown as { path: string; text: string; ifVersion?: number }
    if (host.isRaced || ifVersion !== (host.files.has(path) ? 7 : 0)) return { value: { isSet: false, version: 8 } as never }
    host.files.set(path, text)
    return { value: { isSet: true, version: 8 } as never }
  })
  return host
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 600; turn += 1) await Promise.resolve()
}
const openTab = async ($: $, props: object = PROPS) => {
  const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: props as typeof PROPS })
  await ui.press({ key: 'tab-tools' })
  await quiet(ui)
  return ui
}
type Ui = Awaited<ReturnType<typeof openTab>>
const textOf = async (ui: Ui): Promise<string> => (await ui.findAll({ type: 'Text' })).map(node => node.text).join('\n')
let clock: Host['clock'] | undefined
/** The tab's text once it has stopped changing. A redraw refused while drawing is asked again a moment later. */
const quiet = async (ui: Ui): Promise<string> => {
  let [last, same] = ['', 0]
  for (let look = 0; look < 60 && same < 8; look += 1) {
    await settle()
    await clock?.advance(60)
    const text = await textOf(ui)
    same = text === last ? same + 1 : 0
    last = text
  }
  return last
}
const press = async (ui: Ui, key: string): Promise<string> => {
  await ui.press({ key })
  return quiet(ui)
}
/** Lets a switch that keeps looking run out of tries. */
const waitOut = async (host: Host): Promise<void> => {
  for (let step = 0; step < 20; step += 1) {
    await host.clock.advance(400)
    await settle()
  }
}

describe('the tools tab', () => {
  test('lists the three kinds with trouble first, and changes nothing by itself', async ($, on) => {
    const host = machine(on)
    const ui = await openTab($)
    const servers = await textOf(ui)
    for (const part of ['MCP 3/3 on', 'Skills 2/2 on', 'Plugins 2/2 on', 'connected · 1 tool', 'It could not connect.']) expect(servers).toContain(part)
    expect(servers.indexOf('broken one')).toBeLessThan(servers.indexOf('Slack'))
    const skills = await press(ui, 'tools-section')
    for (const part of ['mine', '12 tokens', 'My own skill', 'docs plugin', 'about 16 tokens of memory']) expect(skills).toContain(part)
    expect(await press(ui, 'tools-section')).toContain('team')
    expect(await press(ui, 'tools-section')).toContain('Slack')
    // A click on a row picks it, and no more.
    await press(ui, 'tool-mcp-claude.ai Slack')
    expect([host.commands, host.ran, [...host.files]]).toEqual([[], [], []])
    await ui.unmount()
  })

  test('t turns a server off and on again, and the row stays put', async ($, on) => {
    const host = machine(on)
    const ui = await openTab($)
    await press(ui, 'tools-down')
    const off = await press(ui, 'tools-switch')
    expect(host.commands).toEqual(['mcp disable claude.ai Slack'])
    expect(off).toContain('MCP 2/3 on')
    // Sorted afresh it would come after this one.
    expect(off.indexOf('Slack')).toBeLessThan(off.indexOf('zeta'))
    expect(host.toasts).toEqual(['Slack is off for this project.'])
    await press(ui, 'tools-switch')
    expect(host.commands).toEqual(['mcp disable claude.ai Slack', 'mcp enable claude.ai Slack'])
    expect(host.toasts[1]).toBe('Slack is on for this project.')
    await ui.unmount()
  })

  test('while Claude works the row says so, and a second press does not queue another', async ($, on) => {
    const host = machine(on)
    let finish = (): void => undefined
    host.idle = new Promise(resolve => { finish = resolve })
    const ui = await openTab($)
    expect(await press(ui, 'tools-switch')).toContain('turning off…')
    await press(ui, 'tools-switch')
    expect(host.toasts[0]).toContain('waiting for Claude to finish')
    finish()
    await settle()
    expect(host.commands).toEqual(['mcp disable broken one'])
    await ui.unmount()
  })

  test('a server that did not change is not called done', async ($, on) => {
    const host = machine(on)
    host.isDeaf = true
    const ui = await openTab($)
    await press(ui, 'tools-switch')
    await waitOut(host)
    expect(host.toasts).toEqual(['broken one did not turn off. Try it in /mcp.'])
    await ui.unmount()
  })

  test('a skill is switched in this project’s own settings, and the rest of the file stays', async ($, on) => {
    const host = machine(on)
    host.files.set(FILE, '{"permissions":{"allow":["Bash(ls)"]}}')
    const ui = await openTab($)
    await press(ui, 'tools-section')
    expect(await press(ui, 'tools-switch')).toContain('Skills 1/2 on')
    expect(JSON.parse(host.files.get(FILE) ?? '')).toEqual({ permissions: { allow: ['Bash(ls)'] }, skillOverrides: { mine: 'off' } })
    await press(ui, 'tools-switch')
    expect(JSON.parse(host.files.get(FILE) ?? '')).toEqual({ permissions: { allow: ['Bash(ls)'] } })
    expect(host.toasts).toEqual(['mine is off for this project.', 'mine is on for this project.'])
    await ui.unmount()
  })

  test('a skill off for every project is turned on here over that', async ($, on) => {
    const host = machine(on)
    host.user = { mine: 'off' }
    const ui = await openTab($)
    await press(ui, 'tools-section')
    await press(ui, 'tool-skills-mine')
    await press(ui, 'tools-switch')
    expect(JSON.parse(host.files.get(FILE) ?? '')).toEqual({ skillOverrides: { mine: 'on' } })
    await ui.unmount()
  })

  test('a setting held before is put back, also after a restart', async ($, on) => {
    const host = machine(on)
    host.files.set(FILE, '{"skillOverrides":{"mine":"name-only"}}')
    const ui = await openTab($)
    await press(ui, 'tools-section')
    await press(ui, 'tools-switch')
    // The store outlives the session, and keeps it for this project only.
    expect(host.saved.get('toolsBefore')).toEqual({ '/work\nmine': 'name-only' })
    await press(ui, 'tools-switch')
    expect(JSON.parse(host.files.get(FILE) ?? '')).toEqual({ skillOverrides: { mine: 'name-only' } })
    expect(host.saved.get('toolsBefore')).toEqual({})
    await ui.unmount()
  })

  for (const [what, prepare] of [
    ['has comments', (host: Host) => host.files.set(FILE, '{ // mine\n}')],
    ['is a link', (host: Host) => { host.files.set(FILE, '{}'); host.links.add(FILE) }],
    ['sits behind a linked folder', (host: Host) => host.links.add('/work/.claude')],
    ['changes meanwhile', (host: Host) => { host.isRaced = true }],
  ] as const) {
    test(`a settings file that ${what} is left alone`, async ($, on) => {
      const host = machine(on)
      prepare(host)
      const before = [...host.files]
      const ui = await openTab($)
      await press(ui, 'tools-section')
      await press(ui, 'tools-switch')
      expect([...host.files]).toEqual(before)
      expect(host.toasts[0]).toContain('could not be edited safely')
      await ui.unmount()
    })
  }

  test('a plugin’s skill has no switch and says what to do instead', async ($, on) => {
    machine(on)
    const ui = await openTab($)
    await press(ui, 'tools-section')
    expect(await press(ui, 'tool-skills-docs:look')).toContain('Turn the plugin on or off instead.')
    expect(await ui.find({ key: 'tools-switch' })).toBeUndefined()
    await ui.unmount()
  })

  test('a shared plugin is switched for this person only, then reloaded and checked', async ($, on) => {
    const host = machine(on)
    const ui = await openTab($)
    await press(ui, 'tools-plugins')
    await press(ui, 'tool-plugins-team@market')
    expect(await press(ui, 'tools-switch')).toContain('Plugins 1/2 on')
    expect([host.ran, host.commands, host.toasts]).toEqual([['claude plugin disable team@market --scope local'], ['reload-plugins'], ['team is off.']])
    host.isOverruled = true
    await press(ui, 'tools-switch')
    expect(host.toasts[1]).toBe('Saved, but team is still off: another settings file decides it.')
    await ui.unmount()
  })

  test('Mochi asks once more before turning itself off, and moving away drops the question', async ($, on) => {
    const host = machine(on)
    const ui = await openTab($)
    await press(ui, 'tools-plugins')
    await press(ui, 'tool-plugins-mochi-crew@mochi-crew')
    expect(await press(ui, 'tools-switch')).toContain('Press t again to turn Mochi off')
    expect(await press(ui, 'tools-down')).not.toContain('Press t again to turn Mochi off')
    await press(ui, 'tool-plugins-mochi-crew@mochi-crew')
    await press(ui, 'tools-switch')
    expect(host.ran).toEqual([])
    await press(ui, 'tools-switch')
    expect(host.ran).toEqual(['claude plugin disable mochi-crew@mochi-crew'])
    await ui.unmount()
  })

  test('/ searches the open list and clears it again', async ($, on) => {
    machine(on)
    const ui = await openTab($)
    await press(ui, 'tools-search')
    await ui.input({ key: 'tools-query', text: ' SLACK ' })
    await settle()
    const found = await textOf(ui)
    expect(found).toContain('1 of 3 match “SLACK”')
    expect(found).not.toContain('broken one')
    expect(await press(ui, 'tools-search')).toContain('broken one')
    await ui.unmount()
  })

  test('a plugin list that cannot be read says so and is read again on 7', async ($, on) => {
    const host = machine(on)
    host.isListBroken = true
    const ui = await openTab($)
    expect(await press(ui, 'tools-plugins')).toContain('could not be read')
    host.isListBroken = false
    await press(ui, 'tab-tools')
    expect(await press(ui, 'tools-plugins')).toContain('team')
    await ui.unmount()
  })

  test('the lists are read when the tab opens or something is switched, never by drawing', async ($, on) => {
    const host = machine(on)
    const ui = await openTab($)
    expect(host.lists).toBe(1)
    for (const key of ['tools-down', 'tools-section', 'tools-section', 'tools-down']) await press(ui, key)
    expect(host.lists).toBe(1)
    await press(ui, 'tools-mcp')
    await press(ui, 'tools-switch')
    expect(host.lists).toBe(2)
    await ui.unmount()
  })

  test('fits a small pane', async ($, on) => {
    machine(on)
    const ui = await openTab($, { ...PROPS, bodyColumns: 34, scroll: { offset: 0, bodyRows: 14 } })
    expect(await textOf(ui)).toContain('MCP 3/3 on')
    await ui.unmount()
  })
})
