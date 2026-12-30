/**
 * The News tab's wiring: Claude Code's own changelog, read from the copy it keeps on disk. The
 * docs are searched and the model is asked only on a key press, and only about public text.
 * Functions that take `$` and are imported elsewhere are `function` declarations: the plugin
 * validator follows `$` across an import only into those.
 */

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { NewsView, Provider } from '../types'
import { keptDetail, turnedDetail } from './netView'
import type { DocsSection, NewsEntry, NewsPrompt, NewsSetup, Release } from './newsParse'
import { commandOf, compareVersions, docsUrl, entriesFor, explainPrompt, nextNewsFilter, parseChangelog, parseDocs, plainReply, releasesToShow, summaryId, summaryPrompt } from './newsParse'
import type { Asked, NewsRow } from './newsView'
import { entryLines, movedEntry, newsListRows, pickedEntry, summaryLines } from './newsView'

export const FRESH_NEWS_VIEW: NewsView = { screen: 'list', selected: null, filter: 'highlights', earlier: 0, line: 0 }
const newsView = atom({ plugin: 'mochi-crew', key: 'newsView' } as const, FRESH_NEWS_VIEW)
const newsRevision = atom({ plugin: 'mochi-crew', key: 'newsRevision' } as const, 0)
const UNKNOWN_PROVIDER: Provider = 'unknown'
const meterProvider = atom({ plugin: 'mochi-crew', key: 'meterProvider' } as const, UNKNOWN_PROVIDER)

/** The version read up to, in the store. */
const SEEN_KEY = 'newsSeen'
const CHANGELOG_URL = 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md'
const FETCH_TIMEOUT_MS = 15_000
const MODEL_TIMEOUT_MS = 60_000
const RETRY_MS = 15_000
/** Releases one press of "earlier" adds. */
const EARLIER_STEP = 5

type News = { readonly releases: readonly Release[]; readonly running: string; readonly seen: string | null; readonly platform: string }
let news: Asked<News> | undefined
const docsByEntry = new Map<string, Asked<DocsSection | null>>()
const searches = new Map<string, Promise<DocsSection | null>>()
/** Entries explained while the docs were out of reach, which may be explained again. */
const undocumented = new Set<string>()
/** Explanations by entry, and summaries by what they were made from. */
const replies = new Map<string, Asked<string>>()
let retryAt = 0
let drawn = { lines: 0, page: 1 }

function logDebug($: EngineInterface, what: string, error: unknown): void {
  $.ui.log(`mochi-crew: news could not ${what}: ${String(error)}`, { to: 'debug' })
}

const REDRAW_MS = 50
const MAX_REDRAWS = 5

/** Asks for a redraw. The engine refuses the write while a drawing is under way, so it is then asked again. */
function bump($: EngineInterface, tries = MAX_REDRAWS): void {
  void update($, newsRevision, current => current + 1).catch((error: unknown) => {
    logDebug($, 'redraw', error)
    if (tries > 1) $.clock.after(REDRAW_MS, () => bump($, tries - 1))
  })
}

/** Where Claude Code keeps the changelog it last downloaded. */
async function changelogPath($: EngineInterface): Promise<string> {
  const folder = await $.env.get('CLAUDE_CONFIG_DIR')
  return `${folder === undefined || folder === '' ? `${(await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? ''}/.claude` : folder}/cache/changelog.md`
}

const VERSION = /^\d+\.\d+\.\d+/

async function newsFrom($: EngineInterface, text: string): Promise<News> {
  const { version } = await $.session.version()
  const saved = await $.store.get(SEEN_KEY).catch((error: unknown) => logDebug($, 'read what was read', error))
  const { platform } = await $.session.info()
  return {
    releases: parseChangelog(text), running: VERSION.exec(version)?.[0] ?? '0.0.0',
    seen: typeof saved === 'string' && VERSION.test(saved) ? saved : null, platform: platform ?? 'unknown',
  }
}

const MISSING = 'Claude Code has not saved its changelog here yet. Press g to get it from GitHub.'

/** Reads the changelog off the drawing's path, until it has it. */
function load($: EngineInterface, now: number): void {
  // One that was missing may have been saved since.
  if (news !== undefined && !(news.state === 'failed' && now >= retryAt)) return
  retryAt = now + RETRY_MS
  news = { state: 'loading' }
  void changelogPath($).then(path => $.fs.read(path)).then(text => newsFrom($, text))
    .then(value => { news = { state: 'ready', value } })
    .catch((error: unknown) => {
      logDebug($, 'read the changelog', error)
      news = { state: 'failed', why: MISSING }
    })
    .finally(() => bump($))
}

/** Whether the copy at hand lacks the version running, as it does right after an update. */
const isBehind = ({ releases, running }: News): boolean => compareVersions(releases[0]?.version ?? '0.0.0', running) < 0

/** Gets the changelog from GitHub, for a copy that is missing or older than this version. */
export async function fetchNews($: EngineInterface): Promise<string | null> {
  if (news?.state === 'loading') return null
  const before = news
  news = { state: 'loading' }
  bump($)
  try {
    const { ok, status, text } = await $.http.fetch(CHANGELOG_URL, { timeoutMs: FETCH_TIMEOUT_MS })
    if (!ok) throw new Error(`status ${status}`)
    news = { state: 'ready', value: await newsFrom($, text) }
    return null
  } catch (error: unknown) {
    logDebug($, 'get the changelog', error)
    news = before
    return 'Could not get the changelog from GitHub.'
  } finally {
    bump($)
  }
}

type Shown = { readonly view: NewsView; readonly releases: readonly Release[]; readonly entries: readonly NewsEntry[]; readonly picked: NewsEntry | undefined }

async function readShown($: EngineInterface, value: News): Promise<Shown> {
  const view = await read($, newsView)
  const setup: NewsSetup = { platform: value.platform, provider: await read($, meterProvider) }
  const releases = releasesToShow(value.releases, value.running, value.seen, view.earlier)
  const entries = entriesFor(releases, view.filter, setup)
  return { view, releases, entries, picked: pickedEntry(entries, view.selected) }
}

const current = (): News | null => (news?.state === 'ready' ? news.value : null)

/** Moves the pick, or turns a page of what is open. */
export async function moveNews($: EngineInterface, by: number): Promise<null> {
  const value = current()
  if (value === null) return null
  const { entries } = await readShown($, value)
  await update($, newsView, (view): NewsView => view.screen === 'list'
    ? { ...view, selected: movedEntry(entries, view.selected, by) }
    : { ...view, line: turnedDetail(keptDetail(view.line, drawn.lines, drawn.page), by, drawn.lines, drawn.page) })
  return null
}

export async function stepNewsFilter($: EngineInterface): Promise<null> {
  await update($, newsView, (view): NewsView => ({ ...view, filter: nextNewsFilter(view.filter), selected: null }))
  return null
}

export async function showEarlier($: EngineInterface): Promise<null> {
  await update($, newsView, (view): NewsView => ({ ...view, earlier: view.earlier + EARLIER_STEP }))
  return null
}

/** Marks everything up to the running version as read, so the tab next shows only what comes after. */
export async function markNewsRead($: EngineInterface): Promise<string> {
  const value = current()
  if (value === null) return 'There is nothing to mark yet.'
  // Up to what the copy holds: a release it lacks was not shown.
  const newest = value.releases.find(({ version }) => compareVersions(version, value.running) <= 0)?.version
  if (newest === undefined) return 'There is nothing to mark yet.'
  await $.store.set(SEEN_KEY, newest)
  news = { state: 'ready', value: { ...value, seen: newest } }
  await update($, newsView, (view): NewsView => ({ ...FRESH_NEWS_VIEW, filter: view.filter }))
  bump($)
  return `Read up to ${newest}. This tab now waits for what comes next.`
}

async function searchDocs($: EngineInterface, entry: NewsEntry): Promise<DocsSection | null> {
  docsByEntry.set(entry.id, { state: 'loading' })
  bump($)
  try {
    const { ok, status, text } = await $.http.fetch(docsUrl(entry), { timeoutMs: FETCH_TIMEOUT_MS })
    if (!ok) throw new Error(`status ${status}`)
    const value = parseDocs(text)
    docsByEntry.set(entry.id, { state: 'ready', value })
    return value
  } catch (error: unknown) {
    logDebug($, 'search the docs', error)
    docsByEntry.set(entry.id, { state: 'failed', why: 'The docs could not be reached. Close this and open it again to retry.' })
    return null
  } finally {
    searches.delete(entry.id)
    bump($)
  }
}

/** The docs section closest to an entry, asked for once; a failure may be asked for again. */
async function docsFor($: EngineInterface, entry: NewsEntry): Promise<DocsSection | null> {
  const known = docsByEntry.get(entry.id)
  if (known?.state === 'ready') return known.value
  // Opening and explaining at once share one search.
  const search = searches.get(entry.id) ?? searchDocs($, entry)
  searches.set(entry.id, search)
  return search
}

/** Opens an entry and looks it up in the docs, or goes back to the list; without an id, the picked one. */
export async function openNews($: EngineInterface, id?: string): Promise<null> {
  const value = current()
  if (value === null) return null
  const { view, entries, picked } = await readShown($, value)
  if (view.screen !== 'list') {
    await update($, newsView, (now): NewsView => ({ ...now, screen: 'list', line: 0 }))
    return null
  }
  // A line that just left the list is not taken for another.
  const entry = id === undefined ? picked : entries.find(one => one.id === id)
  if (entry === undefined) return null
  await update($, newsView, (now): NewsView => ({ ...now, screen: 'entry', selected: entry.id, line: 0 }))
  void docsFor($, entry)
  return null
}

/** Asks the model once for `key`; what it answered is kept while Claude Code runs. */
async function ask($: EngineInterface, key: string, model: string, promptFor: () => NewsPrompt | Promise<NewsPrompt>): Promise<void> {
  const known = replies.get(key)?.state
  if (known === 'loading' || (known === 'ready' && !undocumented.has(key))) return
  replies.set(key, { state: 'loading' })
  bump($)
  try {
    const result = await $.model.complete({ model, ...(await promptFor()), timeoutMs: MODEL_TIMEOUT_MS })
    const text = result.isAnswered ? plainReply(result.text) : ''
    if (!result.isAnswered) logDebug($, 'get an answer', result.reason)
    replies.set(key, text === '' ? { state: 'failed', why: `${model} gave no answer. Press the key again to retry.` } : { state: 'ready', value: text })
  } catch (error: unknown) {
    logDebug($, 'ask the model', error)
    replies.set(key, { state: 'failed', why: `${model} could not be asked. Press the key again to retry.` })
  }
  bump($)
}

/** Opens the picked entry and has the model explain it from the docs. */
export async function explainNews($: EngineInterface, model: string): Promise<null> {
  const value = current()
  if (value === null) return null
  const { picked } = await readShown($, value)
  if (picked === undefined) return null
  await update($, newsView, (view): NewsView => ({ ...view, screen: 'entry', selected: picked.id, line: 0 }))
  void ask($, picked.id, model, async () => {
    const docs = await docsFor($, picked)
    if (docsByEntry.get(picked.id)?.state === 'failed') undocumented.add(picked.id)
    else undocumented.delete(picked.id)
    return explainPrompt(picked, docs)
  })
  return null
}

/** Has the model sum up the entries listed. */
export async function summarizeNews($: EngineInterface, model: string): Promise<string | null> {
  const value = current()
  if (value === null) return null
  const { entries } = await readShown($, value)
  if (entries.length === 0) return 'There is nothing listed to sum up.'
  await update($, newsView, (view): NewsView => ({ ...view, screen: 'summary', line: 0 }))
  void ask($, summaryId(entries), model, () => summaryPrompt(entries))
  return null
}

/** Puts the picked entry's command in the prompt box. It is never sent, and never replaces a draft. */
export async function tryNews($: EngineInterface): Promise<string | null> {
  const value = current()
  const picked = value === null ? undefined : (await readShown($, value)).picked
  const command = picked === undefined ? null : commandOf(picked)
  if (command === null) return 'This one has no command to try.'
  const name = command.slice(1).split(' ')[0] ?? ''
  if (!(await $.command.list()).some(one => one.name === name)) return `/${name} is not among this session's commands.`
  if ((await $.prompt.read()).text.trim() !== '') return 'Your prompt already holds text. Send or clear it first.'
  const { isFilled } = await $.prompt.fill({ text: command })
  return isFilled ? `${command} is in your prompt. Press enter there to run it.` : `Could not reach the prompt. The command is ${command}`
}

export type NewsKeys = { readonly screen: NewsView['screen']; readonly canTry: boolean; readonly canFetch: boolean; readonly hasEntries: boolean; readonly isMissing: boolean; readonly canSumUp: boolean }

/** What the tab's keys do right now. */
export async function readNewsKeys($: EngineInterface): Promise<NewsKeys> {
  await read($, newsRevision)
  const value = current()
  if (value === null) return { screen: 'list', canTry: false, canFetch: news?.state === 'failed', hasEntries: false, isMissing: true, canSumUp: false }
  const { view, entries, picked } = await readShown($, value)
  return {
    screen: view.screen, canTry: view.screen !== 'summary' && picked !== undefined && commandOf(picked) !== null,
    canFetch: view.screen === 'list' && isBehind(value), hasEntries: entries.length > 0, isMissing: false,
    // Offered again on its own screen only when it failed.
    canSumUp: entries.length > 0 && (view.screen === 'list' || (view.screen === 'summary' && replies.get(summaryId(entries))?.state === 'failed')),
  }
}

/** The tab's lines in `columns` by `budget`. */
export async function readNewsRows($: EngineInterface, columns: number, budget: number, model: string, now: number): Promise<readonly NewsRow[]> {
  await read($, newsRevision)
  load($, now)
  const value = current()
  if (value === null) return [{ key: 'news-state', cells: [{ text: news?.state === 'failed' ? news.why : 'Reading the changelog…', tone: 'dim' }] }]
  const { view, releases, entries, picked } = await readShown($, value)
  if (view.screen === 'list' || (view.screen === 'entry' && picked === undefined)) {
    const rows = newsListRows({ releases, entries, filter: view.filter, selected: view.selected, seen: value.seen }, columns, isBehind(value) && budget > 2 ? budget - 1 : budget)
    return isBehind(value) && budget > 2 ? [...rows, { key: 'news-behind', cells: [{ text: `This copy stops before ${value.running}. Press g to get the newest from GitHub.`, tone: 'dim' }] }] : rows
  }
  const key = summaryId(entries)
  const lines = view.screen === 'entry' && picked !== undefined
    ? entryLines(picked, replies.get(picked.id), docsByEntry.get(picked.id), model, columns)
    : summaryLines(replies.get(key), entries.length, model, columns)
  const page = Math.max(1, budget - 1)
  drawn = { lines: lines.length, page }
  const first = keptDetail(view.line, lines.length, page)
  const last = Math.min(lines.length, first + page)
  return [...lines.slice(first, last), ...(lines.length > page ? [{ key: 'news-place', cells: [{ text: `lines ${first + 1}–${last} of ${lines.length}`, tone: 'dim' as const }] }] : [])].slice(0, Math.max(1, budget))
}
