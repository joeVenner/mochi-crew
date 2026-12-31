import { describe, expect, test } from 'claude-code/testing'

import { inOrder, isSelf, matching, parsePlugins, pluginItems, serverItems, skillItems, sortedItems, withOverride } from '../hooks/toolsList'
import type { ToolItem } from '../hooks/toolsList'
import { movedItem, pickedItem, toolRows, toolSections } from '../hooks/toolsView'
import type { ToolsView } from '../types'

const server = (name: string, state = 'connected', scope = 'user') => ({ name, scope, state })
const VIEW: ToolsView = { section: 'skills', selected: null, query: '', isSearching: false, confirming: null }
const textOf = (rows: ReturnType<typeof toolRows>): string[] => rows.map(({ cells }) => cells.map(cell => cell.text).join(''))

describe('MCP servers', () => {
  test('say in plain words how they stand, where they come from and how many tools they bring', () => {
    const items = serverItems(
      [server('claude.ai Slack', 'connected', 'claudeai'), server('claude.ai Gmail', 'needs-auth'), server('plugin:docs:search', 'failed', 'plugin'), server('mine', 'disabled', 'project'), server('late', 'pending')],
      [{ serverName: 'claude.ai Slack' }, { serverName: 'claude.ai Slack' }, { serverName: 'mine' }],
    )
    expect(items.map(({ name, state, status, from }) => [name, state, status, from])).toEqual([
      ['Slack', 'on', 'connected · 2 tools', 'claude.ai'], ['Gmail', 'trouble', 'needs sign-in', 'claude.ai'],
      ['search', 'trouble', 'failed', 'docs plugin'], ['mine', 'off', 'off', 'this project'], ['late', 'on', 'connecting', 'yours'],
    ])
    expect(items.map(({ id }) => id)).toContain('claude.ai Slack')
  })

  test('a name the command would read as something else is never passed on', () => {
    for (const name of ['all', 'ALL', '', ' x', 'x ', 'a\nb', 'a  b', 'a\u0007', 'claude.ai\u00a0Slack']) expect([name, serverItems([server(name)], [])[0]?.fixed === null]).toEqual([name, false])
    for (const name of ['claude.ai Google Drive', 'plugin:a:b', 'allies']) expect(serverItems([server(name)], [])[0]?.fixed).toBe(null)
  })
})

describe('skills', () => {
  const listed = [
    { name: 'mine', source: 'userSettings', tokens: 20 }, { name: 'big', source: 'built-in', tokens: 400 },
    { name: 'docs:look', source: 'plugin', pluginName: 'docs', tokens: 9 }, { name: 'remote', source: 'mcp', tokens: 9 }, { name: 'set', source: 'policySettings', tokens: 9 },
  ]
  const commands = [{ name: 'mine', description: 'Does it', source: 'user' }, { name: 'held', description: 'Held back', source: 'user' }, { name: 'quiet', description: 'Quiet', source: 'user' }, { name: 'help', description: '', source: 'builtin' }]
  const items = skillItems(listed, { held: 'off', big: 'name-only', solo: 'user-invocable-only' }, commands)
  const find = (name: string): ToolItem | undefined => items.find(item => item.name === name)

  test('list what Claude is told, what is held back, and never a built-in command', () => {
    expect(items.map(({ name }) => name).sort()).toEqual(['big', 'docs:look', 'held', 'mine', 'quiet', 'remote', 'set', 'solo'])
    expect([find('mine')?.status, find('mine')?.about, find('mine')?.from]).toEqual(['20 tokens', 'Does it', 'yours'])
    expect([find('held')?.state, find('held')?.fixed]).toEqual(['off', null])
    expect([find('big')?.status, find('solo')?.status, find('quiet')?.status]).toEqual(['name only', 'only you can run it', 'not told to Claude'])
  })

  test('those a setting cannot reach say what to do instead', () => {
    expect([find('docs:look')?.fixed, find('remote')?.fixed, find('set')?.fixed, find('quiet')?.fixed].map(why => typeof why)).toEqual(['string', 'string', 'string', 'string'])
    expect([find('mine')?.fixed, find('big')?.fixed]).toEqual([null, null])
  })

  test('a skill named like an object’s own method is not taken for a setting', () => {
    expect(skillItems([{ name: 'toString', source: 'userSettings', tokens: 3 }], {}, [])[0]?.status).toBe('3 tokens')
  })
})

describe('plugins', () => {
  const json = JSON.stringify([
    { id: 'mochi-crew@mochi-crew', scope: 'user', enabled: true }, { id: 'verbs@builtin', scope: 'user', enabled: false, displayName: 'Spinner verbs', summary: 'Words' },
    { id: 'team@market', scope: 'project', enabled: true }, { id: 'boss@market', scope: 'managed', enabled: true }, { id: '--all@x', scope: 'user', enabled: true },
    { id: 'verbs@builtin', scope: 'project', enabled: true }, { enabled: true }, null,
  ])
  const HERE = { root: '/work', named: new Set<string>() }
  const items = pluginItems(parsePlugins(json, HERE), [{ name: 'team', state: 'failed' }])

  test('are listed once each, with an error told', () => {
    expect(items.map(({ name, state, from }) => [name, state, from])).toEqual([
      ['mochi-crew', 'on', 'yours'], ['Spinner verbs', 'off', 'built in'], ['team', 'trouble', 'this project'], ['boss', 'on', 'your organization'], ['--all', 'on', 'yours'],
    ])
  })

  test('a shared one is switched in the person’s own settings, and an option is never passed as a name', () => {
    expect(items.map(({ scope, fixed }) => [scope, fixed === null])).toEqual([[undefined, true], ['local', true], ['local', true], [undefined, false], [undefined, false]])
    expect(items.map(isSelf)).toEqual([true, false, false, false, false])
  })

  test('an answer that is no list is refused', () => {
    expect(() => parsePlugins('{}', HERE)).toThrow()
    expect(() => parsePlugins('oops', HERE)).toThrow()
  })

  test('one the project has a word on is never switched in the shared settings', () => {
    const row = (more: object): string => JSON.stringify([{ id: 'team@market', scope: 'user', enabled: true, ...more }])
    const scopeOf = (text: string, named: readonly string[] = []) => pluginItems(parsePlugins(text, { root: '/work', named: new Set(named) }), [])[0]?.scope
    expect([scopeOf(row({})), scopeOf(row({ projectEnabled: true })), scopeOf(row({ enabled: false }), ['team@market'])]).toEqual([undefined, 'local', 'local'])
  })

  test('an install for another project does not make it this project’s', () => {
    const rows = [{ id: 'team@market', scope: 'project', enabled: true, projectPath: '/other', projectEnabled: true }, { id: 'team@market', scope: 'user', enabled: true, projectEnabled: false }]
    for (const order of [rows, [...rows].reverse()]) {
      const items = pluginItems(parsePlugins(JSON.stringify(order), HERE), [])
      expect(items.map(({ from, scope }) => [from, scope])).toEqual([['yours', undefined]])
    }
  })

  test('one that only another project has is not listed', () => {
    const row = (more: object): string => JSON.stringify([{ id: 'team@market', scope: 'project', enabled: false, projectPath: '/other', ...more }])
    expect(parsePlugins(row({}), HERE)).toHaveLength(0)
    expect([parsePlugins(row({ projectPath: '/work' }), HERE).length, parsePlugins(row({}), { root: '/work', named: new Set(['team@market']) }).length]).toEqual([1, 1])
  })
})

describe('the settings edit', () => {
  const FILE = '{\n  "permissions": { "allow": ["Bash(ls)"] },\n  "skillOverrides": { "other": "name-only" },\n  "env": { "A": "1" }\n}'
  test('changes one skill and keeps everything else', () => {
    expect(JSON.parse(withOverride(FILE, 'mine', 'off'))).toEqual({ permissions: { allow: ['Bash(ls)'] }, env: { A: '1' }, skillOverrides: { other: 'name-only', mine: 'off' } })
    expect(JSON.parse(withOverride(withOverride(FILE, 'mine', 'off'), 'mine', null))).toEqual(JSON.parse(FILE))
    expect(withOverride('', 'mine', 'off')).toBe('{\n  "skillOverrides": {\n    "mine": "off"\n  }\n}\n')
    expect(JSON.parse(withOverride('{"skillOverrides":{"mine":"off"}}', 'mine', null))).toEqual({})
  })

  test('never repeats what the file holds when it cannot be read', () => {
    let said = ''
    try {
      withOverride('{"env":{"KEY":sk-test-123456789}}', 'mine', 'off')
    } catch (error: unknown) {
      said = String(error)
    }
    expect(said).toContain('not plain JSON')
    expect(said).not.toContain('sk-')
  })

  test('refuses a file it does not understand', () => {
    for (const text of ['{ // note\n}', '[]', '"x"', 'null', '{"skillOverrides":[]}', '{"a":1']) expect(() => withOverride(text, 'mine', 'off')).toThrow()
  })
})

const item = (id: string, state: ToolItem['state'] = 'on', tokens = 0, more: Partial<ToolItem> = {}): ToolItem => ({ kind: 'skills', id, name: id, state, status: 'ok', from: 'yours', about: `about ${id}`, tokens, fixed: null, ...more })

describe('order and search', () => {
  test('trouble, then on from the largest, then off; a switched row stays where it was', () => {
    const sorted = sortedItems([item('z', 'off', 9), item('b'), item('big', 'on', 50), item('a'), item('bad', 'trouble')])
    expect(sorted.map(({ id }) => id)).toEqual(['bad', 'big', 'a', 'b', 'z'])
    expect(inOrder([item('new'), item('a', 'off'), item('big')], sorted.map(({ id }) => id)).map(({ id }) => id)).toEqual(['big', 'a', 'new'])
  })

  test('finds by name, source or description, whatever the case', () => {
    const items = [item('Alpha'), item('beta', 'on', 0, { from: 'docs plugin' }), item('c', 'on', 0, { about: 'Draws ALPHAS' })]
    expect(matching(items, ' alpha ').map(({ id }) => id)).toEqual(['Alpha', 'c'])
    expect(matching(items, 'docs').map(({ id }) => id)).toEqual(['beta'])
    expect(matching(items, '  ')).toHaveLength(3)
  })

  test('the pick stops at both ends and falls back to the first', () => {
    const items = [item('a'), item('b')]
    expect([movedItem(items, 'b', 1), movedItem(items, null, -1), movedItem(items, 'gone', 1), movedItem([], null, 1), pickedItem(items, 'gone')?.id]).toEqual(['b', 'a', 'b', null, 'a'])
  })
})

describe('the drawing', () => {
  const items = Array.from({ length: 30 }, (_one, at) => item(`skill-${at}`, 'on', 10))
  const list = (view: Partial<ToolsView> = {}, shown = items, note: string | null = null) => ({ view: { ...VIEW, ...view }, listing: { items, note }, shown, waiting: new Map([['skills:skill-1', 'turning off…']]) })

  test('fits every size, and keeps the picked row in view', () => {
    for (const columns of [20, 30, 45, 60, 90, 160]) {
      for (const budget of [1, 2, 3, 5, 12, 40]) {
        for (const confirming of [null, 'skill-25']) {
          const rows = toolRows(list({ selected: 'skill-25', confirming }), columns, budget)
          expect(rows.length).toBeLessThanOrEqual(budget)
          for (const line of textOf(rows)) expect([columns, line.length <= columns]).toEqual([columns, true])
          const isSeen = textOf(rows).some(line => line.startsWith('› ') || line.startsWith('Press t again'))
          expect(isSeen).toBe(true)
        }
      }
    }
  })

  test('shows what is under way, what the picked one is, and a list that could not be read', () => {
    const text = textOf(toolRows(list({ selected: 'skill-1' }), 90, 12)).join('\n')
    for (const part of ['about 300 tokens', '› ● skill-1', 'turning off…', 'about skill-1']) expect(text).toContain(part)
    expect(textOf(toolRows(list({}, items, 'Could not read'), 90, 12)).join('\n')).toContain('Could not read')
    expect(textOf(toolRows({ ...list(), listing: { items: [], note: 'Reading' }, shown: [] }, 90, 12))).toEqual(['Reading'])
    expect(textOf(toolRows(list({ query: 'zz' }, []), 90, 12)).join('')).toContain('Nothing matches “zz”')
  })

  test('the question and the advice are told in full in a narrow pane', () => {
    expect(textOf(toolRows(list({ selected: 'skill-1', confirming: 'skill-1' }), 32, 8)).join(' ')).toContain('Press j to leave it on.')
    const fixed = [item('x', 'on', 0, { fixed: 'It comes with a plugin. Turn the plugin on or off instead.' })]
    expect(textOf(toolRows({ ...list({}, fixed), listing: { items: fixed, note: null } }, 32, 8)).join(' ')).toContain('on or off instead.')
  })

  test('a name cannot draw outside its line', () => {
    const line = textOf(toolRows(list({}, [item('x\u001b[31m\nred')]), 90, 1)).join('')
    expect(/[\u0000-\u001f]/.test(line)).toBe(false)
  })

  test('headings count what is on, and only the open one stays in a narrow pane', () => {
    const listings = { mcp: { items: [item('a'), item('b', 'off')], note: null }, skills: { items, note: null }, plugins: { items: [], note: 'Reading' } }
    expect(toolSections(listings, 'mcp', 90).map(({ text }) => text)).toEqual(['MCP 1/2 on', 'Skills 30/30 on', 'Plugins'])
    expect(toolSections(listings, 'skills', 28).map(({ text }) => text)).toEqual(['Skills 30/30 on'])
  })
})
