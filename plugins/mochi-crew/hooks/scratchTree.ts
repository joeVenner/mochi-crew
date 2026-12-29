import type { HudCell } from './charts'
import { safeText } from './fileTree'
import { gutter } from './hud'
import { formatBytes } from './netView'
import { textWidth, wrapText } from './textWidth'

/** One entry of a folder as `$.fs.list` gives it, a folder's time filled in. */
export type ScratchEntry = { readonly name: string; readonly kind: 'file' | 'dir' | 'other'; readonly size: number; readonly mtimeMs: number; readonly isLink: boolean }

/** A temp path a tool call named; `who` is the subagent's role, or Claude. */
export type UsedPath = { readonly path: string; readonly who: string; readonly at: number; readonly entry: ScratchEntry | null }

/** What was read from disk: the scratchpad's folder, and the folders opened in it, by path. */
export type ScratchDisk = { readonly root: string | null; readonly folders: ReadonlyMap<string, readonly ScratchEntry[]>; readonly used: readonly UsedPath[] }

export const EMPTY_DISK: ScratchDisk = { root: null, folders: new Map(), used: [] }

/** A line of the tab that can be picked: a file or folder and how deep it stands. */
export type ScratchItem = { readonly path: string; readonly entry: ScratchEntry; readonly depth: number; readonly isOpen: boolean; readonly who: string | null; readonly isGone: boolean; readonly label: string }

export type ScratchRow = { readonly key: string; readonly cells: readonly HudCell[]; readonly path?: string }

const MAX_USED = 200
/** Only this much of a command is searched for paths. */
const MAX_TEXT = 32 * 1024
const TEMP_PATH = /(?<![\w./~)}-])(?:\/private)?\/(?:tmp|var\/folders)\/[^\s'"`;|&<>()$*?{}[\]\\,:=]+/g

/** The same in quotes, where a name may hold spaces and signs. */
const QUOTED_TEMP_PATH = /(?<=^|[\s=(>])(?:"((?:\/private)?\/(?:tmp|var\/folders)\/[^"\n]+)"|'((?:\/private)?\/(?:tmp|var\/folders)\/[^'\n]+)')/g

/** One spelling for a path: macOS reaches `/tmp` and `/var` as `/private/tmp` and `/private/var` too. */
export const plainPath = (path: string): string => path.replace(/^\/private(?=\/(?:tmp|var)\/)/, '').replace(/\/+$/, '')

const isUnder = (folder: string, path: string): boolean => path === folder || path.startsWith(`${folder}/`)

// `..` could lead anywhere, so such a path is not followed.
const isTempName = (path: string): boolean => /^\/(?:tmp|var\/folders)\/./.test(path) && !path.split('/').some(part => part === '..' || part === '.')

/** A file tool's own path, whole, when it is a temp one. */
export const tempPathOf = (file: string): readonly string[] => [plainPath(file)].filter(isTempName)

/** The temp files and folders a command names. One that goes on with a variable or a pattern is not known whole. */
export const tempPathsIn = (text: string): readonly string[] => {
  const quoted: string[] = []
  const source = text.slice(0, MAX_TEXT).replace(QUOTED_TEMP_PATH, (whole: string, double: string | undefined, single: string | undefined) => {
    // In double quotes a variable or a backslash still means something.
    if (single === undefined && /[$`\\]/.test(double ?? '')) return whole
    quoted.push(plainPath(single ?? double ?? ''))
    return "''"
  })
  const found = [...source.matchAll(TEMP_PATH)]
    .filter(match => !/[$*?{[\\]/.test(source[match.index + match[0].length] ?? ''))
    .map(match => plainPath(match[0].replace(/(?<![./])[.!]+$/, '')))
  // In the order the command names them.
  return [...new Set([...quoted, ...found])].filter(isTempName).sort((a, b) => text.indexOf(a) - text.indexOf(b))
}

/** Remembers a path, the newest use first. */
export const withUsed = (used: readonly UsedPath[], fresh: UsedPath): readonly UsedPath[] => [fresh, ...used.filter(({ path }) => path !== fresh.path)].slice(0, MAX_USED)

const newestFirst = (entries: readonly ScratchEntry[]): readonly ScratchEntry[] =>
  [...entries].sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))

/** Everything that can be picked, in the order it is drawn: the scratchpad's tree, then the other temp paths. */
export const scratchItems = ({ root, folders, used }: ScratchDisk, open: readonly string[]): { readonly tree: readonly ScratchItem[]; readonly others: readonly ScratchItem[] } => {
  const usedBy = new Map(used.map(({ path, who }) => [path, who]))
  const itemsIn = (folder: string, depth: number): readonly ScratchItem[] =>
    newestFirst(folders.get(folder) ?? []).flatMap((entry): readonly ScratchItem[] => {
      const path = `${folder}/${entry.name}`
      const isOpen = entry.kind === 'dir' && open.includes(path)
      const item: ScratchItem = { path, entry, depth, isOpen, who: usedBy.get(path) ?? null, isGone: false, label: entry.name }
      return isOpen ? [item, ...itemsIn(path, depth + 1)] : [item]
    })
  const others = used
    .filter(({ path }) => root === null || !isUnder(root, path))
    .flatMap(({ path, who, entry }): readonly ScratchItem[] => {
      const isOpen = entry?.kind === 'dir' && open.includes(path)
      const shown = entry ?? { name: path, kind: 'file', size: 0, mtimeMs: 0, isLink: false }
      const item: ScratchItem = { path, entry: shown, depth: 0, isOpen, who, isGone: entry === null, label: path }
      return isOpen ? [item, ...itemsIn(path, 1)] : [item]
    })
  const tree = root === null ? [] : itemsIn(root, 0)
  // A path shows once: where its folder is open rather than on its own, and in the tree before all.
  const nested = new Set(others.filter(item => item.depth > 0).map(item => item.path))
  const shown = new Set(tree.map(item => item.path))
  let isDropped = false
  const once = others.filter(item => {
    // What is under a dropped line goes with it.
    if (item.depth === 0) isDropped = nested.has(item.path)
    if (isDropped || shown.has(item.path)) return false
    shown.add(item.path)
    return true
  })
  return { tree, others: once }
}

/** The path `by` lines from the picked one, which is the first until another is. */
export const movedPath = (items: readonly ScratchItem[], selected: string | null, by: number): string | null => {
  const at = items.findIndex(item => item.path === selected)
  return items[Math.max(0, Math.min(items.length - 1, Math.max(0, at) + by))]?.path ?? null
}

export const pickedItem = (items: readonly ScratchItem[], selected: string | null): ScratchItem | undefined =>
  items.find(item => item.path === selected) ?? items[0]

export const formatAge = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  return seconds < 86_400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86_400)}d`
}

const SIZE = 7
const AGE = 6
const WHO = 15
/** Narrower than this, who touched a file is left out. */
const MIN_WHO_COLUMNS = 56

const cutTo = (text: string, width: number): string => (textWidth(text) <= width ? text : width <= 1 ? '…' : `${wrapText(text, width - 1)[0] ?? ''}…`)
const padded = (text: string, width: number): string => {
  const kept = cutTo(text, width - 1)
  return kept + ' '.repeat(Math.max(0, width - textWidth(kept)))
}
/** A long path keeps its end, where the name is. */
const cutStart = (text: string, width: number): string => {
  if (textWidth(text) <= width) return text
  const chars = [...text]
  while (chars.length > 0 && textWidth(chars.join('')) >= width) chars.shift()
  return `…${chars.join('')}`
}

const itemRow = (item: ScratchItem, isPicked: boolean, columns: number, now: number): ScratchRow => {
  const { entry, depth, isOpen, who, isGone, label } = item
  const hasWho = columns >= MIN_WHO_COLUMNS
  const width = Math.max(8, columns - 2 - SIZE - AGE - (hasWho ? WHO : 0))
  const mark = entry.kind === 'dir' ? (isOpen ? '▾ ' : '▸ ') : '  '
  const head = `${'  '.repeat(Math.min(depth, 8))}${mark}`
  const name = cutStart(`${safeText(label)}${entry.kind === 'dir' ? '/' : ''}`, Math.max(4, width - head.length - 1))
  const note = isGone ? 'gone' : entry.isLink ? 'link' : entry.kind === 'file' ? formatBytes(entry.size) : ''
  return {
    key: `scratch-${item.path}`,
    path: item.path,
    cells: [
      { text: isPicked ? '› ' : '  ', tone: 'accent' },
      { text: padded(head + name, width), tone: isGone ? 'dim' : entry.kind === 'dir' ? 'accent' : 'value' },
      { text: note.padStart(SIZE - 1).padEnd(SIZE), tone: 'dim' },
      { text: (entry.mtimeMs > 0 ? formatAge(now - entry.mtimeMs) : '').padStart(AGE - 1).padEnd(AGE), tone: 'dim' },
      ...(hasWho ? [{ text: cutTo(safeText(who ?? ''), WHO - 1), tone: 'dim' as const }] : []),
    ],
  }
}

/** The tab's list: a line of totals, the tree, then the other temp paths, in a window around the picked line. */
export const scratchRows = (disk: ScratchDisk, open: readonly string[], selected: string | null, columns: number, budget: number, now: number): readonly ScratchRow[] => {
  const { tree, others } = scratchItems(disk, open)
  const top = disk.root === null ? [] : disk.folders.get(disk.root) ?? []
  const bytes = top.reduce((sum, entry) => sum + entry.size, 0)
  const head: ScratchRow = {
    key: 'scratch-head',
    cells: [
      { text: gutter('scratch'), tone: 'label' },
      { text: disk.root === null ? 'no scratchpad in this session' : top.length === 0 ? 'empty' : `${top.length} here · ${formatBytes(bytes)} in files`, tone: 'value' },
      { text: others.length === 0 ? '' : ` · ${disk.used.filter(({ path }) => disk.root === null || !isUnder(disk.root, path)).length} elsewhere`, tone: 'dim' },
    ],
  }
  const picked = pickedItem([...tree, ...others], selected)?.path
  const lines: readonly ScratchRow[] = [
    ...tree.map(item => itemRow(item, item.path === picked, columns, now)),
    ...(others.length === 0 ? [] : [{ key: 'scratch-others', cells: [{ text: 'also used', tone: 'label' as const }] }]),
    ...others.map(item => itemRow(item, item.path === picked, columns, now)),
  ]
  if (lines.length === 0) return [head, { key: 'scratch-empty', cells: [{ text: 'Temp files and folders show here as Claude makes them.', tone: 'dim' as const }] }].slice(0, Math.max(1, budget))
  const room = Math.max(1, budget - 1)
  const at = Math.max(0, lines.findIndex(line => line.path === picked))
  const start = Math.max(0, Math.min(lines.length - room, at - Math.floor(room / 2)))
  const shown = lines.slice(start, start + room)
  return budget < 2 ? shown : [head, ...shown]
}

/** Whether a real path may be read or opened from here: inside the scratchpad, or a temp folder. */
export const isTempPath = (realPath: string, rootReal: string | null): boolean =>
  (rootReal !== null && isUnder(rootReal, realPath)) || (/^\/(?:tmp|var\/folders)\/./.test(plainPath(realPath)) && !realPath.split('/').includes('..'))
