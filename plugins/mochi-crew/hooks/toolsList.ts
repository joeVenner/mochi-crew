/** What the Tools tab lists and what a switch would do, worked out from plain data. */

export type ToolKind = 'mcp' | 'skills' | 'plugins'
export const TOOL_KINDS: readonly ToolKind[] = ['mcp', 'skills', 'plugins']

export type ToolItem = {
  readonly kind: ToolKind
  /** The name Claude Code knows it by. */
  readonly id: string
  readonly name: string
  readonly state: 'on' | 'off' | 'trouble'
  readonly status: string
  readonly from: string
  readonly about: string
  readonly tokens: number
  /** Why it cannot be switched here; null when it can. */
  readonly fixed: string | null
  /** The settings a plugin's switch is saved in, when not the ones Claude Code picks. */
  readonly scope?: 'local'
}

export type ServerState = { readonly name: string; readonly scope: string; readonly state: string }
export type PluginState = { readonly name: string; readonly state: string }
export type ServerTool = { readonly serverName: string }
export type ListedSkill = { readonly name: string; readonly source: string; readonly pluginName?: string; readonly tokens: number }
export type Command = { readonly name: string; readonly description: string; readonly source: string }
export type Overrides = Readonly<Record<string, string>>
export type InstalledPlugin = {
  readonly id: string
  readonly scope: string
  readonly isEnabled: boolean
  readonly name: string
  readonly about: string
  /** Whether this project's settings, shared or not, have a word on it. */
  readonly isProjects: boolean
}
/** The project open now, and the plugins its settings name. */
export type ProjectPlugins = { readonly root: string; readonly named: ReadonlySet<string> }

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

const CONNECTOR = 'claude.ai '
const PLUGIN_SERVER = /^plugin:([^:]+):(.+)$/
const SERVER_STATUS: Readonly<Record<string, string>> = { connected: 'connected', pending: 'connecting', failed: 'failed', 'needs-auth': 'needs sign-in', disabled: 'off' }
const PLACES: Readonly<Record<string, string>> = { user: 'yours', project: 'this project', local: 'this project', claudeai: 'claude.ai', dynamic: 'this session', builtin: 'built in', managed: 'your organization', enterprise: 'your organization' }

/**
 * `/mcp disable all` means every server, and the name is typed as a command: only a plain one is
 * passed on. A space of another kind could make it read as another server's name.
 */
const isSafeServerName = (name: string): boolean => name.trim() === name && name !== '' && name.toLowerCase() !== 'all' && !/[\u0000-\u001f\u007f]|\s{2}|[^\S ]/.test(name)

export const serverItems = (servers: readonly ServerState[], tools: readonly ServerTool[]): readonly ToolItem[] => servers.map(({ name, scope, state }): ToolItem => {
  const [, plugin, own] = PLUGIN_SERVER.exec(name) ?? []
  const count = tools.filter(tool => tool.serverName === name).length
  const isConnector = name.startsWith(CONNECTOR)
  return {
    kind: 'mcp', id: name, name: own ?? (isConnector ? name.slice(CONNECTOR.length) : name),
    state: state === 'disabled' ? 'off' : state === 'failed' || state === 'needs-auth' ? 'trouble' : 'on',
    status: `${SERVER_STATUS[state] ?? state}${state === 'connected' && count > 0 ? ` · ${count} ${count === 1 ? 'tool' : 'tools'}` : ''}`,
    from: plugin !== undefined ? `${plugin} plugin` : isConnector ? 'claude.ai' : PLACES[scope] ?? scope,
    about: state === 'needs-auth' ? 'Sign in with /mcp, or turn it off here.' : state === 'failed' ? 'It could not connect. /mcp shows why.' : 'On or off for this project only.',
    tokens: 0,
    fixed: isSafeServerName(name) ? null : 'This name cannot be passed on safely. Use /mcp for it.',
  }
})

const SKILL_PLACES: Readonly<Record<string, string>> = { userSettings: 'yours', projectSettings: 'this project', policySettings: 'your organization', 'built-in': 'built in', syncedSkills: 'claude.ai', mcp: 'an MCP server', user: 'yours', builtin: 'built in' }
const SKILL_FIXED: Readonly<Record<string, string>> = {
  plugin: 'It comes with a plugin. Turn the plugin on or off instead.',
  mcp: 'It comes with an MCP server. Turn the server on or off instead.',
  policySettings: 'Your organization set this one.',
}
const SKILL_STATUS: Readonly<Record<string, string>> = { off: 'off', 'name-only': 'name only', 'user-invocable-only': 'only you can run it' }
const NOT_LISTED = 'Claude is not told about this one, so there is nothing to save here. /skills can change it.'

/** The skills Claude is told about, those a setting holds back, and the person's own that are not told of. */
export const skillItems = (listed: readonly ListedSkill[], overrides: Overrides, commands: readonly Command[]): readonly ToolItem[] => {
  const told = new Map(listed.map(skill => [skill.name, skill]))
  const known = new Map(commands.map(command => [command.name, command]))
  const names = new Set([...told.keys(), ...Object.keys(overrides), ...commands.filter(({ source }) => source === 'user').map(({ name }) => name)])
  return [...names].map((name): ToolItem => {
    const [skill, command, override] = [told.get(name), known.get(name), Object.hasOwn(overrides, name) ? overrides[name] : undefined]
    const source = skill?.source ?? command?.source ?? ''
    const isOff = override === 'off'
    const tokens = isOff ? 0 : skill?.tokens ?? 0
    return {
      kind: 'skills', id: name, name, state: isOff ? 'off' : 'on',
      status: SKILL_STATUS[override ?? ''] ?? (skill === undefined ? 'not told to Claude' : `${tokens} tokens`),
      from: skill?.pluginName === undefined ? SKILL_PLACES[source] ?? source : `${skill.pluginName} plugin`,
      about: command?.description ?? '', tokens,
      fixed: SKILL_FIXED[source] ?? (skill === undefined && override === undefined ? NOT_LISTED : null),
    }
  })
}

const PLUGIN_ID = /^[A-Za-z0-9_][\w.-]*@[A-Za-z0-9_][\w.-]*$/
const SELF = 'mochi-crew'
export const isSelf = ({ kind, id }: ToolItem): boolean => kind === 'plugins' && id.split('@')[0] === SELF

/** Reads `claude plugin list --json`, without what only other projects have; throws when it is not a list. */
export const parsePlugins = (text: string, { root, named }: ProjectPlugins): readonly InstalledPlugin[] => {
  const parsed: unknown = JSON.parse(text)
  if (!Array.isArray(parsed)) throw new Error('the plugin list is not a list')
  const rows = parsed.filter(isRecord).filter(row => textOf(row.id) !== '')
  // An install for another project is listed here too, and even reads as on when this person has it as well.
  const isElsewhere = (row: Readonly<Record<string, unknown>>): boolean => textOf(row.projectPath) !== '' && row.projectPath !== root
  const here = rows.filter(row => !isElsewhere(row))
  const others = rows.filter(row => isElsewhere(row) && !here.some(({ id }) => id === row.id) && (row.enabled === true || named.has(textOf(row.id))))
  const found = [...here, ...others].map((row): InstalledPlugin => {
    const id = textOf(row.id)
    return {
      id, scope: textOf(row.scope), isEnabled: row.enabled === true, name: textOf(row.displayName) || (id.split('@')[0] ?? id), about: textOf(row.summary),
      isProjects: named.has(id) || here.some(other => other.id === id && (other.scope === 'project' || other.scope === 'local' || other.projectEnabled === true)),
    }
  })
  // One installed both for the person and the project is listed twice, and is one plugin.
  return found.filter(({ id }, at) => found.findIndex(other => other.id === id) === at)
}

export const pluginItems = (plugins: readonly InstalledPlugin[], loaded: readonly PluginState[]): readonly ToolItem[] => plugins.map((plugin): ToolItem => {
  const hasFailed = plugin.isEnabled && loaded.some(({ name, state }) => state === 'failed' && name === plugin.id.split('@')[0])
  const isBuiltIn = plugin.id.endsWith('@builtin')
  return {
    kind: 'plugins', id: plugin.id, name: plugin.name,
    state: hasFailed ? 'trouble' : plugin.isEnabled ? 'on' : 'off', status: hasFailed ? 'has an error' : plugin.isEnabled ? 'on' : 'off',
    from: isBuiltIn ? 'built in' : PLACES[plugin.scope] ?? plugin.scope, about: plugin.about, tokens: 0,
    fixed: plugin.scope === 'managed' ? 'Your organization set this one.' : PLUGIN_ID.test(plugin.id) ? null : 'This name cannot be passed on safely. Use /plugin for it.',
    // Left to choose, Claude Code edits the project's shared settings; the switch is this person's alone.
    ...(plugin.isProjects ? { scope: 'local' as const } : {}),
  }
})

const RANK: Readonly<Record<ToolItem['state'], number>> = { trouble: 0, on: 1, off: 2 }

/** Trouble first, then what is on (the largest first), then what is off. */
export const sortedItems = (items: readonly ToolItem[]): readonly ToolItem[] =>
  [...items].sort((a, b) => RANK[a.state] - RANK[b.state] || b.tokens - a.tokens || a.name.localeCompare(b.name))

/** Keeps the rows where they were, so one just switched does not jump away; new ones come last. */
export const inOrder = (items: readonly ToolItem[], order: readonly string[]): readonly ToolItem[] => {
  const place = new Map(order.map((id, at) => [id, at]))
  return [...items].sort((a, b) => (place.get(a.id) ?? order.length) - (place.get(b.id) ?? order.length))
}

export const matching = (items: readonly ToolItem[], query: string): readonly ToolItem[] => {
  const wanted = query.trim().toLowerCase()
  return wanted === '' ? items : items.filter(({ name, from, about }) => `${name}\n${from}\n${about}`.toLowerCase().includes(wanted))
}

export const overridesOf = (value: unknown): Overrides =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}

/** The parser's own words could quote the file, so they go no further. */
const parsedSettings = (text: string): unknown => {
  try {
    return text.trim() === '' ? {} : JSON.parse(text)
  } catch {
    throw new Error('the settings file is not plain JSON')
  }
}

/**
 * A settings file's text with one skill's override set, or taken out with null. Everything else in
 * it stays. Throws when the file does not hold what a settings file does, so it is never replaced.
 */
export const withOverride = (text: string, skill: string, value: string | null): string => {
  const settings = parsedSettings(text)
  if (!isRecord(settings)) throw new Error('the settings file does not hold an object')
  const { skillOverrides } = settings
  if (skillOverrides !== undefined && !isRecord(skillOverrides)) throw new Error('skillOverrides is not an object')
  const others = Object.entries(skillOverrides ?? {}).filter(([name]) => name !== skill)
  const kept = Object.fromEntries(value === null ? others : [...others, [skill, value]])
  const rest = Object.entries(settings).filter(([key]) => key !== 'skillOverrides')
  const next = Object.keys(kept).length === 0 ? rest : [...rest, ['skillOverrides', kept] as const]
  return `${JSON.stringify(Object.fromEntries(next), null, 2)}\n`
}
