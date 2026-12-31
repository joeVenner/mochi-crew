/**
 * The Tools tab's wiring: it lists the session's MCP servers, skills and plugins, and switches the
 * picked one on a key press. A switch is read back before it is called done, since another settings
 * file can overrule it. Functions that take `$` and are imported elsewhere are `function`
 * declarations: the plugin validator follows `$` across an import only into those.
 */

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { ToolsView } from '../types'
import { safeText } from './fileTree'
import { TOOL_KINDS, inOrder, isRecord, isSelf, matching, overridesOf, parsePlugins, pluginItems, serverItems, skillItems, sortedItems, withOverride } from './toolsList'
import type { Command, InstalledPlugin, ListedSkill, Overrides, PluginState, ServerState, ServerTool, ToolItem, ToolKind } from './toolsList'
import { movedItem, pickedItem, toolRows, toolSections } from './toolsView'
import type { Listing, ToolRow, ToolSection } from './toolsView'

export const FRESH_TOOLS_VIEW: ToolsView = { section: 'mcp', selected: null, query: '', isSearching: false, confirming: null }
const toolsView = atom({ plugin: 'mochi-crew', key: 'toolsView' } as const, FRESH_TOOLS_VIEW)
const toolsRevision = atom({ plugin: 'mochi-crew', key: 'toolsRevision' } as const, 0)

const LIST_TIMEOUT_MS = 20_000
const SWITCH_TIMEOUT_MS = 30_000
const SETTLE_MS = 400
const SETTLE_TRIES = 15
const QUERY_LIMIT = 60

type Skills = { readonly listed: readonly ListedSkill[]; readonly serverTools: readonly ServerTool[]; readonly overrides: Overrides; readonly commands: readonly Command[] }
/** Something read from outside: the last answer stays on show while it is read again. */
type Source<T> = { value?: T; isLoading: boolean; isStale: boolean; hasFailed: boolean }
const freshSource = <T,>(): Source<T> => ({ isLoading: false, isStale: false, hasFailed: false })
const skillSource = freshSource<Skills>()
const pluginSource = freshSource<readonly InstalledPlugin[]>()
/** What each switch under way is doing, by `kind:id`. */
const waiting = new Map<string, string>()
/** The order each section was first drawn in, held until the tab is opened again. */
const orders = new Map<ToolKind, readonly string[]>()
/** Sections to sort afresh once their new list is in. */
const unsorted = new Set<ToolKind>()

function logDebug($: EngineInterface, what: string, error: unknown): void {
  $.ui.log(`mochi-crew: tools could not ${what}: ${String(error)}`, { to: 'debug' })
}

const REDRAW_MS = 50
const MAX_REDRAWS = 5

/** Asks for a redraw. The engine refuses the write while a drawing is under way, so it is then asked again. */
function bump($: EngineInterface, tries = MAX_REDRAWS): void {
  void update($, toolsRevision, current => current + 1).catch((error: unknown) => {
    logDebug($, 'redraw', error)
    if (tries > 1) $.clock.after(REDRAW_MS, () => bump($, tries - 1))
  })
}

async function serversNow($: EngineInterface): Promise<readonly ServerState[]> {
  return (await $.state.get({ plugin: 'engine', key: 'servers' })).value ?? []
}

async function pluginsNow($: EngineInterface): Promise<readonly PluginState[]> {
  return (await $.state.get({ plugin: 'engine', key: 'plugins' })).value ?? []
}

async function readOverrides($: EngineInterface): Promise<Overrides> {
  return overridesOf((await $.settings.read()).skillOverrides)
}

async function readSkills($: EngineInterface): Promise<Skills> {
  // `summary` is worked out on this machine; `full` would send requests.
  const { context } = await $.session.usage({ breakdown: 'summary' })
  return {
    listed: context.breakdown?.skills?.skillFrontmatter ?? [], serverTools: context.breakdown?.mcpTools ?? [],
    overrides: await readOverrides($), commands: await $.command.list(),
  }
}

async function readPlugins($: EngineInterface): Promise<readonly InstalledPlugin[]> {
  const root = await $.session.root()
  const { exitCode, stdout } = await $.process.run(['claude', 'plugin', 'list', '--json'], { cwd: root, timeoutMs: LIST_TIMEOUT_MS })
  if (exitCode !== 0) throw new Error(`claude plugin list ended with ${exitCode}`)
  const inProject = await Promise.all((['project', 'local'] as const).map(source => $.settings.read({ source })))
  const named = new Set(inProject.flatMap(({ enabledPlugins }) => (isRecord(enabledPlugins) ? Object.keys(enabledPlugins) : [])))
  return parsePlugins(stdout, { root, named })
}

/**
 * Reads a source off the caller's path; one asked for meanwhile is read once more after. Called from
 * events only: Claude Code stops a program a drawing started once a newer drawing replaces it.
 */
function load<T>($: EngineInterface, kind: ToolKind, source: Source<T>, get: () => Promise<T>): void {
  source.isStale = source.isLoading
  if (source.isLoading) return
  source.isLoading = true
  void get().then(value => {
    source.value = value
    source.hasFailed = false
    if (unsorted.delete(kind)) orders.delete(kind)
  }).catch((error: unknown) => {
    logDebug($, 'read a list', error)
    source.hasFailed = true
  }).finally(() => {
    source.isLoading = false
    if (source.isStale) load($, kind, source, get)
    bump($)
  })
}

/** Has the lists read again. The servers are the engine's own value, which needs no reading. */
export function readToolLists($: EngineInterface): void {
  load($, 'skills', skillSource, () => readSkills($))
  load($, 'plugins', pluginSource, () => readPlugins($))
}

/** Reads the lists for a tab just opened, and sorts them afresh. */
export function openTools($: EngineInterface): void {
  orders.clear()
  for (const kind of ['skills', 'plugins'] as const) unsorted.add(kind)
  readToolLists($)
}

const listingOf = <T,>(kind: ToolKind, source: Source<T>, items: (value: T) => readonly ToolItem[]): Listing => ({
  items: source.value === undefined ? [] : arranged(kind, items(source.value)),
  note: source.hasFailed ? 'This list could not be read. Press 7 to try again.' : source.value === undefined ? 'Reading the list…' : null,
})

const arranged = (kind: ToolKind, items: readonly ToolItem[]): readonly ToolItem[] => {
  const order = orders.get(kind) ?? sortedItems(items).map(({ id }) => id)
  if (items.length > 0) orders.set(kind, order)
  return inOrder(items, order)
}

type Shown = { readonly view: ToolsView; readonly listings: Readonly<Record<ToolKind, Listing>>; readonly shown: readonly ToolItem[]; readonly picked: ToolItem | undefined }

async function readShown($: EngineInterface): Promise<Shown> {
  const view = await read($, toolsView)
  const servers = await serversNow($)
  const loaded = await pluginsNow($)
  const listings: Shown['listings'] = {
    mcp: { items: arranged('mcp', serverItems(servers, skillSource.value?.serverTools ?? [])), note: null },
    skills: listingOf('skills', skillSource, value => skillItems(value.listed, value.overrides, value.commands)),
    plugins: listingOf('plugins', pluginSource, value => pluginItems(value, loaded)),
  }
  const shown = matching(listings[view.section].items, view.query)
  return { view, listings, shown, picked: pickedItem(shown, view.selected) }
}

export async function moveTools($: EngineInterface, by: number): Promise<null> {
  const { shown } = await readShown($)
  await update($, toolsView, (view): ToolsView => ({ ...view, selected: movedItem(shown, view.selected, by), confirming: null }))
  return null
}

export async function pickTool($: EngineInterface, id: string): Promise<null> {
  await update($, toolsView, (view): ToolsView => ({ ...view, selected: id, confirming: null }))
  return null
}

/** Opens a section; without one, the next. */
export async function openToolSection($: EngineInterface, kind?: ToolKind): Promise<null> {
  await update($, toolsView, ({ section }): ToolsView => ({
    ...FRESH_TOOLS_VIEW, section: kind ?? TOOL_KINDS[(TOOL_KINDS.indexOf(section) + 1) % TOOL_KINDS.length] ?? 'mcp',
  }))
  return null
}

/** Shows the search field, or takes away the field or the search in force. */
export async function toggleToolSearch($: EngineInterface): Promise<null> {
  await update($, toolsView, (view): ToolsView => ({ ...view, query: '', isSearching: view.query === '' && !view.isSearching, confirming: null }))
  return null
}

export async function searchTools($: EngineInterface, text: string): Promise<null> {
  await update($, toolsView, (view): ToolsView => ({ ...view, query: text.trim().slice(0, QUERY_LIMIT), isSearching: false, selected: null, confirming: null }))
  return null
}

/** Looks until `isDone` says so; false when it never does. */
async function settles($: EngineInterface, isDone: () => Promise<boolean>): Promise<boolean> {
  for (let tries = SETTLE_TRIES; tries > 0; tries -= 1) {
    if (await isDone()) return true
    await $.clock.sleep(SETTLE_MS)
  }
  return isDone()
}

const wordFor = (isOn: boolean): string => (isOn ? 'on' : 'off')

async function switchServer($: EngineInterface, { id, name }: ToolItem, isOn: boolean): Promise<string> {
  await $.command.run({ command: 'mcp', args: `${isOn ? 'enable' : 'disable'} ${id}` })
  const isDone = await settles($, async () => (await serversNow($)).some(server => server.name === id && (server.state !== 'disabled') === isOn))
  return isDone ? `${name} is ${wordFor(isOn)} for this project.` : `${name} did not turn ${wordFor(isOn)}. Try it in /mcp.`
}

async function switchPlugin($: EngineInterface, { id, name, scope }: ToolItem, isOn: boolean): Promise<string> {
  const argv = ['claude', 'plugin', isOn ? 'enable' : 'disable', id, ...(scope === undefined ? [] : ['--scope', scope])]
  const cwd = await $.session.root()
  // It may write the same file a skill's switch does.
  const { exitCode, stderr } = await queued(settingsQueue, () => $.process.run(argv, { cwd, timeoutMs: SWITCH_TIMEOUT_MS }))
  if (exitCode !== 0) {
    logDebug($, 'switch a plugin', stderr)
    return `${name} did not turn ${wordFor(isOn)}. Try it in /plugin.`
  }
  try {
    await $.command.run({ command: 'reload-plugins', args: '' })
    pluginSource.value = await readPlugins($)
  } catch (error: unknown) {
    logDebug($, 'check a switched plugin', error)
    return `Saved, but Mochi could not check that ${name} is ${wordFor(isOn)}. /reload-plugins applies it.`
  }
  const isDone = pluginSource.value.some(plugin => plugin.id === id && plugin.isEnabled === isOn)
  return isDone ? `${name} is ${wordFor(isOn)}.` : `Saved, but ${name} is still ${wordFor(!isOn)}: another settings file decides it.`
}

const SETTINGS_FOLDER = '.claude'
const SETTINGS_FILE = 'settings.local.json'

/** Changes one skill's entry in this project's own, unshared settings; everything else there stays. */
async function saveOverride($: EngineInterface, skill: string, value: string | null): Promise<void> {
  const folder = `${await $.session.root()}/${SETTINGS_FOLDER}`
  const path = `${folder}/${SETTINGS_FILE}`
  const [folderNow, before] = await Promise.all([folder, path].map(async one => ((await $.fs.exists(one)) ? $.fs.stat(one) : undefined)))
  // A project can bring a link that leads out of it.
  if (folderNow?.isLink === true || before?.isLink === true) throw new Error('the settings are behind a link')
  if (before !== undefined && before.version === undefined) throw new Error('the settings file cannot be checked for changes')
  const text = before === undefined ? '' : await $.fs.read(path)
  const { isSet } = await $.fs.write(path, withOverride(text, skill, value), { ifVersion: before?.version ?? 0 })
  if (!isSet) throw new Error('the settings file changed meanwhile')
}

/** In the store: what skills were set to before they were turned off here, by project and name. */
const BEFORE_KEY = 'toolsBefore'

async function settingsBefore($: EngineInterface): Promise<Overrides> {
  return overridesOf(await $.store.get(BEFORE_KEY))
}

/** Keeps what a skill was set to, or forgets it. */
async function keepBefore($: EngineInterface, key: string, value: string | undefined): Promise<void> {
  const kept = await settingsBefore($)
  if (value === undefined && !Object.hasOwn(kept, key)) return
  const others = Object.entries(kept).filter(([name]) => name !== key)
  await $.store.set(BEFORE_KEY, Object.fromEntries(value === undefined ? others : [...others, [key, value]]))
}

/** What turning a skill on must save: what it was, `on` over another file's word, or nothing. */
async function valueForOn($: EngineInterface, skill: string, key: string): Promise<string | null> {
  const kept = await settingsBefore($)
  if (Object.hasOwn(kept, key)) return kept[key] ?? null
  const others = await Promise.all((['user', 'project'] as const).map(source => $.settings.read({ source })))
  return others.some(settings => Object.hasOwn(overridesOf(settings.skillOverrides), skill)) ? 'on' : null
}

async function switchSkill($: EngineInterface, { id, name }: ToolItem, isOn: boolean): Promise<string> {
  const current = await readOverrides($)
  const before = Object.hasOwn(current, id) ? current[id] : undefined
  const key = `${await $.session.root()}\n${id}`
  try {
    await saveOverride($, id, isOn ? await valueForOn($, id, key) : 'off')
  } catch (error: unknown) {
    logDebug($, 'save a skill', error)
    return `${name} was not changed: ${SETTINGS_FOLDER}/${SETTINGS_FILE} could not be edited safely. Try it in /skills.`
  }
  await keepBefore($, key, isOn || before === 'off' ? undefined : before).catch((error: unknown) => logDebug($, 'keep a skill’s setting', error))
  const isDone = await settles($, async () => {
    const { overrides, listed } = skillSource.value = await readSkills($)
    return isOn ? overrides[id] !== 'off' : overrides[id] === 'off' && !listed.some(skill => skill.name === id)
  })
  return isDone ? `${name} is ${wordFor(isOn)} for this project.` : `Saved, but ${name} is still ${wordFor(!isOn)}: another settings file may decide it.`
}

type Queue = { last: Promise<unknown> }
/** Commands wait for Claude to finish; a skill's setting does not, so it is not held up behind them. */
const commandQueue: Queue = { last: Promise.resolve() }
const settingsQueue: Queue = { last: Promise.resolve() }

/** One switch at a time, so two never write over each other. */
const queued = <T,>(queue: Queue, task: () => Promise<T>): Promise<T> => {
  const run = queue.last.then(task)
  // The caller hears of a failure; the next one in line goes ahead all the same.
  queue.last = run.catch(() => undefined)
  return run
}

async function switchItem($: EngineInterface, item: ToolItem, isOn: boolean): Promise<string> {
  switch (item.kind) {
    case 'mcp': return switchServer($, item, isOn)
    case 'skills': return switchSkill($, item, isOn)
    case 'plugins': return switchPlugin($, item, isOn)
  }
}

/** Turns the picked item off, or on when it is off. Mochi's own plugin asks once more first. */
export async function switchTool($: EngineInterface): Promise<string | null> {
  const { view, picked } = await readShown($)
  if (picked === undefined) return null
  if (picked.fixed !== null) return picked.fixed
  const key = `${picked.kind}:${picked.id}`
  if (waiting.has(key)) return safeText(`${picked.name} is still being switched. It may be waiting for Claude to finish.`)
  const isOn = picked.state === 'off'
  if (isSelf(picked) && !isOn && view.confirming !== picked.id) {
    await update($, toolsView, (now): ToolsView => ({ ...now, selected: picked.id, confirming: picked.id }))
    return null
  }
  waiting.set(key, `turning ${wordFor(isOn)}…`)
  try {
    await update($, toolsView, (now): ToolsView => ({ ...now, selected: picked.id, confirming: null }))
    bump($)
    return safeText(await queued(picked.kind === 'skills' ? settingsQueue : commandQueue, () => switchItem($, picked, isOn)))
  } catch (error: unknown) {
    logDebug($, 'switch', error)
    return safeText(`${picked.name} was not turned ${wordFor(isOn)}. Press t to try again.`)
  } finally {
    waiting.delete(key)
    readToolLists($)
    bump($)
  }
}

export type ToolKeys = { readonly hasItems: boolean; readonly action: string | null; readonly isSearching: boolean; readonly search: string }

/** What the tab's keys do right now. */
export async function readToolKeys($: EngineInterface): Promise<ToolKeys> {
  await read($, toolsRevision)
  const { view, shown, picked } = await readShown($)
  return {
    hasItems: shown.length > 0, action: picked === undefined || picked.fixed !== null ? null : `turn ${wordFor(picked.state === 'off')}`,
    isSearching: view.isSearching, search: view.query === '' && !view.isSearching ? 'search' : 'clear search',
  }
}

export type ToolsDrawing = { readonly sections: readonly ToolSection[]; readonly rows: readonly ToolRow[] }

/** The tab's headings and lines in `columns` by `budget`. */
export async function readToolsDrawing($: EngineInterface, columns: number, budget: number): Promise<ToolsDrawing> {
  await read($, toolsRevision)
  const { view, listings, shown } = await readShown($)
  // With one line to draw on, it is the picked item: the key must not switch what is not shown.
  const sections = budget < 2 ? [] : toolSections(listings, view.section, columns)
  return { sections, rows: toolRows({ view, listing: listings[view.section], shown, waiting }, columns, Math.max(1, budget - 1)) }
}
