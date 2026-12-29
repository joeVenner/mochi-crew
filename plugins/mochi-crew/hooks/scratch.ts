/**
 * The Scratch tab's wiring: this session's scratchpad and the other temp paths Claude used. Folders
 * are listed only while the tab draws, and only the ones opened; nothing is ever written.
 * Functions that take `$` and are imported elsewhere are `function` declarations: the plugin
 * validator follows `$` across an import only into those.
 */

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer, ToolCallResult } from 'claude-code'

import type { ScratchView, Worker } from '../types'
import { launchersFor } from './editor'
import { maskText } from './netMask'
import { keptDetail, turnedDetail } from './netView'
import type { ScratchDisk, ScratchEntry, ScratchItem, ScratchRow } from './scratchTree'
import { EMPTY_DISK, isTempPath, movedPath, pickedItem, plainPath, scratchItems, scratchRows, withUsed } from './scratchTree'
import { safeText } from './fileTree'
import { wrapText } from './textWidth'
import { isSecretPath } from './tutorDigest'

export const FRESH_SCRATCH_VIEW: ScratchView = { selected: null, open: [], preview: null, line: 0 }
const scratchView = atom({ plugin: 'mochi-crew', key: 'scratchView' } as const, FRESH_SCRATCH_VIEW)
const scratchRevision = atom({ plugin: 'mochi-crew', key: 'scratchRevision' } as const, 0)
const workers = atom({ plugin: 'mochi-crew', key: 'workers' } as const, [] as readonly Worker[])

/** The least time between two reads of the disk; a slow read stretches it. */
const REFRESH_MS = 2_000
/** Reading may take at most this share of the time. */
const REFRESH_SHARE = 20
/** Folders whose own time is asked for, per folder listed. */
const MAX_FOLDER_STATS = 60
const MAX_OPEN = 30
const PREVIEW_BYTES = 64 * 1024
/** Read past the preview and dropped again once masked, so a secret at the cut is whole when looked for. */
const PREVIEW_MARGIN = 1024
const OPEN_MS = 5_000

let disk: ScratchDisk = EMPTY_DISK
let rootReal: string | null = null
let nextReadAt = 0
let isReading = false
// Something changed while the disk was being read, so what that read finds is already old.
let mustReadAgain = false
let nextDraw: Timer | undefined
// Another conversation's read or note must not land in this one.
let epoch = 0
// Module-local on purpose: a file's text may hold secrets, and any plugin can read $.state.
let preview: { readonly path: string; readonly text: string; readonly isCut: boolean } | null = null
let drawn = { lines: 0, page: 1 }

function logDebug($: EngineInterface, what: string, error: unknown): void {
  $.ui.log(`mochi-crew: scratch could not ${what}: ${String(error)}`, { to: 'debug' })
}

function bump($: EngineInterface): void {
  void update($, scratchRevision, current => current + 1).catch((error: unknown) => logDebug($, 'redraw', error))
}

/** A path as it stands on disk, or null when it is not there. */
async function entryAt($: EngineInterface, path: string): Promise<ScratchEntry | null> {
  const stat = await $.fs.stat(path).catch(() => null)
  if (stat === null) return null
  // Through a linked folder it may stand anywhere, and even its size is then not for this tab.
  if (!stat.isLink && (await realTemp($, path)) === null) return null
  return  { name: path, kind: stat.isLink ? 'other' : stat.kind, size: stat.isLink ? 0 : stat.size, mtimeMs: stat.isLink ? 0 : stat.mtimeMs, isLink: stat.isLink }
}

async function listFolder($: EngineInterface, folder: string): Promise<readonly ScratchEntry[]> {
  const entries = await $.fs.list(folder)
  // The listing gives no time for a folder, and the newest should come first.
  const asked = new Set(entries.filter(entry => entry.kind === 'dir').slice(0, MAX_FOLDER_STATS).map(entry => entry.name))
  return Promise.all(entries.map(async (entry): Promise<ScratchEntry> => {
    const { name, kind, size, isLink } = entry
    const mtimeMs = asked.has(name) ? (await $.fs.stat(`${folder}/${name}`).catch(() => undefined))?.mtimeMs ?? 0 : entry.mtimeMs
    return { name, kind, size, mtimeMs, isLink }
  }))
}

const isSameDisk = (one: ScratchDisk, other: ScratchDisk): boolean =>
  JSON.stringify([one.root, [...one.folders], one.used]) === JSON.stringify([other.root, [...other.folders], other.used])

/** Reads the scratchpad, the folders open and what became of the other paths. */
async function readDisk($: EngineInterface): Promise<void> {
  const during = epoch
  const { scratchpadDir } = await $.session.info()
  const root = scratchpadDir === undefined || scratchpadDir === '' ? null : plainPath(scratchpadDir)
  const real = root === null ? null : (await $.fs.stat(root, { resolve: true }).catch(() => undefined))?.realPath ?? null
  const { open } = await read($, scratchView)
  // A folder is only listed where it really is a temp one: a link could lead anywhere.
  const isListed = async (folder: string): Promise<boolean> => {
    const stat = await $.fs.stat(folder, { resolve: true }).catch(() => undefined)
    return stat?.kind === 'dir' && stat.realPath !== undefined && isTempPath(stat.realPath, real)
  }
  const wanted = [...new Set([...(root === null ? [] : [root]), ...open])]
  const listed = await Promise.all(wanted.map(async folder => {
    const entries = await isListed(folder) ? await listFolder($, folder).catch(() => []) : []
    return [folder, entries] as const
  }))
  const entries = new Map(await Promise.all(disk.used.map(async ({ path }) => [path, await entryAt($, path)] as const)))
  if (during !== epoch) return
  rootReal = real
  // Merged into the latest list: a call may have named another path meanwhile.
  const next: ScratchDisk = { root, folders: new Map(listed), used: disk.used.map(one => (entries.has(one.path) ? { ...one, entry: entries.get(one.path) ?? null } : one)) }
  if (isSameDisk(disk, next)) return
  disk = next
  bump($)
}

/** Asks for a fresh read at the next draw, or right after the one going on. */
function readSoon(): void {
  nextReadAt = 0
  mustReadAgain = isReading
}

async function readUntilFresh($: EngineInterface): Promise<void> {
  do {
    mustReadAgain = false
    await readDisk($)
  } while (mustReadAgain)
}

/** Reads the disk again when it is time to, off the drawing's path, and asks for the next draw: that keeps the list live, and ends once another tab is drawn. */
function refresh($: EngineInterface, now: number): void {
  if (isReading || now < nextReadAt) return
  isReading = true
  void readUntilFresh($)
    .catch((error: unknown) => logDebug($, 'read the disk', error))
    .then(() => $.clock.now())
    .then(end => {
      const wait = Math.max(REFRESH_MS, (end - now) * REFRESH_SHARE)
      nextReadAt = end + wait
      nextDraw?.cancel()
      nextDraw = $.clock.after(wait, () => $.ui.invalidate('ui.render'))
    })
    .catch((error: unknown) => logDebug($, 'read the clock', error))
    .finally(() => { isReading = false })
}

async function noteUsed($: EngineInterface, paths: readonly string[], agentId: string | undefined): Promise<void> {
  const during = epoch
  const at = await $.clock.now()
  const who = agentId === undefined ? 'claude' : (await read($, workers)).find(worker => worker.id === agentId)?.type ?? 'subagent'
  const seen = await Promise.all(paths.map(async path => ({ path, entry: await entryAt($, path) })))
  if (during !== epoch) return
  for (const { path, entry } of seen) {
    // A path that is not there was only spoken of, unless it was seen before and is now gone.
    if (entry === null && !disk.used.some(one => one.path === path)) continue
    disk = { ...disk, used: withUsed(disk.used, { path, who, at, entry }) }
  }
  readSoon()
  bump($)
}

/** Runs a call, then notes the temp paths it named. The call itself is never changed. */
export async function watchTemp($: EngineInterface, paths: readonly string[], agentId: string | undefined, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  if (paths.length === 0) return run()
  try {
    return await run()
  } finally {
    void noteUsed($, paths, agentId).catch((error: unknown) => logDebug($, 'note a path', error))
  }
}

export async function clearScratch($: EngineInterface): Promise<void> {
  epoch += 1
  disk = EMPTY_DISK
  rootReal = null
  preview = null
  readSoon()
  await update($, scratchView, (): ScratchView => FRESH_SCRATCH_VIEW)
  bump($)
}

const allItems = (open: readonly string[]): readonly ScratchItem[] => {
  const { tree, others } = scratchItems(disk, open)
  return [...tree, ...others]
}

/** Moves the pick, or turns a page of the file previewed. */
export async function moveScratch($: EngineInterface, by: number): Promise<null> {
  await update($, scratchView, (current): ScratchView => current.preview === null
    ? { ...current, selected: movedPath(allItems(current.open), current.selected, by) }
    : { ...current, line: turnedDetail(keptDetail(current.line, drawn.lines, drawn.page), by, drawn.lines, drawn.page) })
  return null
}

/** Where a path really is, when that is a temp folder. */
async function realTemp($: EngineInterface, path: string): Promise<{ readonly realPath: string; readonly kind: string; readonly size: number; readonly isLink: boolean } | null> {
  const stat = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
  if (stat?.realPath === undefined || !isTempPath(stat.realPath, rootReal)) return null
  return { realPath: stat.realPath, kind: stat.kind, size: stat.size, isLink: stat.isLink }
}

/** The line named, or the picked one when none is: a line that just left the list is not taken for another. */
const itemFor = (items: readonly ScratchItem[], path: string | undefined, selected: string | null): ScratchItem | undefined =>
  path === undefined ? pickedItem(items, selected) : items.find(item => item.path === path)

type Preview = { readonly text: string; readonly isCut: boolean }
const refusal = (text: string): Preview => ({ text, isCut: false })

/** A file's start as text to show, or why it is not shown. */
async function previewText($: EngineInterface, path: string): Promise<Preview> {
  const real = await realTemp($, path)
  if (real === null) return refusal('It is gone, or leads out of the temp folders.')
  if (real.isLink || real.kind !== 'file') return refusal('Only plain files are previewed.')
  // The name is judged from the scratchpad down: the folders above it are the system's.
  const inside = rootReal !== null && real.realPath.startsWith(`${rootReal}/`) ? real.realPath.slice(rootReal.length + 1) : real.realPath
  if (isSecretPath(inside)) return refusal('Not previewed: its name looks like a secret, or like build output.')
  const text = await $.fs.read(real.realPath, { length: PREVIEW_BYTES + PREVIEW_MARGIN })
  if (text.includes('\0')) return refusal('Not a text file.')
  if (text === '') return refusal('An empty file.')
  const masked = maskText(text.replace(/\t/g, '  '))
  const isCut = real.size > PREVIEW_BYTES + PREVIEW_MARGIN
  return { text: isCut ? masked.slice(0, -PREVIEW_MARGIN) : masked, isCut }
}

/** Opens or closes a folder, or shows a file in the pane; without a path, the picked one. */
export async function toggleScratch($: EngineInterface, path?: string): Promise<null> {
  const view = await read($, scratchView)
  if (view.preview !== null) {
    preview = null
    await update($, scratchView, (current): ScratchView => ({ ...current, preview: null, line: 0 }))
    return null
  }
  const item = itemFor(allItems(view.open), path, view.selected)
  if (item === undefined) return null
  if (item.entry.kind === 'dir') {
    await update($, scratchView, (current): ScratchView => ({
      ...current, selected: item.path,
      open: item.isOpen ? current.open.filter(folder => folder !== item.path) : [...current.open, item.path].slice(-MAX_OPEN),
    }))
    readSoon()
    return null
  }
  const during = epoch
  const shown = await previewText($, item.path).catch((error: unknown) => {
    logDebug($, 'preview a file', error)
    return refusal('It could not be read.')
  })
  // The conversation it was for has ended meanwhile.
  if (during !== epoch) return null
  preview = { path: item.path, ...shown }
  await update($, scratchView, (current): ScratchView => ({ ...current, selected: item.path, preview: item.path, line: 0 }))
  return null
}

/** Opens the picked file in the editor, or shows the picked folder in Finder. */
export async function openScratch($: EngineInterface, surface: string): Promise<string> {
  if (surface !== 'terminal') return 'Opening a file works in the terminal app only.'
  const view = await read($, scratchView)
  const item = itemFor(allItems(view.open), view.preview ?? undefined, view.selected)
  if (item === undefined) return view.preview === null ? 'There is nothing to open yet.' : 'That file is gone.'
  const shown = safeText(item.path)
  const real = await realTemp($, item.path)
  if (real === null) return `Could not open ${shown}: it is gone, or leads out of the temp folders.`
  const env = { VISUAL: await $.env.get('VISUAL'), EDITOR: await $.env.get('EDITOR') }
  // `-R` only shows a folder in Finder; a plain `open` would launch one that is an app.
  const launches = real.kind === 'dir' ? [['open', '-R', real.realPath]] : launchersFor(env, real.realPath, { isWindows: !real.realPath.startsWith('/') })
  for (const argv of launches) {
    try {
      if ((await $.process.run(argv, { timeoutMs: OPEN_MS })).exitCode === 0) return `Opened ${shown}.`
    } catch (error: unknown) {
      logDebug($, `run ${argv[0] ?? ''}`, error)
    }
  }
  return real.kind === 'dir' ? `Could not open Finder. The folder is ${shown}` : `Could not open ${shown}: no editor found (set VISUAL to code, cursor or zed).`
}

/** What the tab's keys do right now. */
export async function readScratchKeys($: EngineInterface): Promise<{ readonly isPreview: boolean; readonly action: string }> {
  await read($, scratchRevision)
  const view = await read($, scratchView)
  const item = pickedItem(allItems(view.open), view.selected)
  return { isPreview: view.preview !== null, action: view.preview !== null ? 'back' : item?.entry.kind === 'dir' ? (item.isOpen ? 'close' : 'unfold') : 'preview' }
}

/** The tab's lines in `columns` by `budget`; drawing it is what keeps the disk read fresh. */
export async function readScratchRows($: EngineInterface, columns: number, budget: number, now: number): Promise<readonly ScratchRow[]> {
  await read($, scratchRevision)
  const view = await read($, scratchView)
  if (view.preview === null) {
    refresh($, now)
    return scratchRows(disk, view.open, view.selected, columns, budget, now)
  }
  // A reload empties the module but not the state: the text is then gone.
  const text = preview?.path === view.preview ? preview.text : 'Press p to go back, then preview it again.'
  const lines = text.split(/\r?\n/).flatMap(line => wrapText(safeText(line), Math.max(10, columns)))
  const page = Math.max(1, budget - 2)
  drawn = { lines: lines.length, page }
  const first = keptDetail(view.line, lines.length, page)
  const last = Math.min(lines.length, first + page)
  return [
    { key: 'preview-title', cells: [{ text: safeText(view.preview.split('/').pop() ?? ''), tone: 'accent' as const }] },
    ...lines.slice(first, last).map((line, index): ScratchRow => ({ key: `preview-${index}`, cells: [{ text: line === '' ? ' ' : line, tone: 'value' }] })),
    { key: 'preview-place', cells: [{ text: `lines ${first + 1}–${last} of ${lines.length}${preview?.isCut === true ? ', the start of the file' : ''}`, tone: 'dim' as const }] },
  ].slice(0, Math.max(1, budget))
}
