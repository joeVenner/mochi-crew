import type { ToolsView } from '../types'
import type { HudCell, HudTone } from './charts'
import { safeText } from './fileTree'
import { wrapWords } from './newsView'
import { textWidth, wrapText } from './textWidth'
import { TOOL_KINDS } from './toolsList'
import type { ToolItem, ToolKind } from './toolsList'

/** One drawn line of the tab; `itemId` makes it a row that picks its item. */
export type ToolRow = { readonly key: string; readonly cells: readonly HudCell[]; readonly itemId?: string }
export type ToolSection = { readonly kind: ToolKind; readonly text: string; readonly isPicked: boolean }

/** A section's items, or why there are none to show yet. */
export type Listing = { readonly items: readonly ToolItem[]; readonly note: string | null }

const TITLES: Readonly<Record<ToolKind, string>> = { mcp: 'MCP', skills: 'Skills', plugins: 'Plugins' }
const EMPTY: Readonly<Record<ToolKind, string>> = { mcp: 'No MCP servers here. /mcp adds one.', skills: 'No skills here.', plugins: 'No plugins here. /plugin adds one.' }
const MARKS: Readonly<Record<ToolItem['state'], { readonly mark: string; readonly tone: HudTone }>> = {
  on: { mark: '● ', tone: 'good' }, off: { mark: '○ ', tone: 'dim' }, trouble: { mark: '! ', tone: 'alert' },
}
const SECTION_GAP = 2
const EDGE = 4
const STATUS = 22
const FROM = 18
const MIN_NAME = 10
/** Names get this much before where they come from is told too. */
const ROOMY_NAME = 24
const MAX_NAME = 34

const cut = (text: string, width: number): string => (textWidth(text) <= width ? text : width <= 1 ? '…' : `${wrapText(text, width - 1)[0] ?? ''}…`)
const pad = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - textWidth(text)))
const oneLine = (text: string): string => safeText(text.replace(/\s+/g, ' ').trim())

/** The three headings with how many are on; only the open one where they do not all fit. */
export const toolSections = (listings: Readonly<Record<ToolKind, Listing>>, picked: ToolKind, columns: number): readonly ToolSection[] => {
  const sections = TOOL_KINDS.map((kind): ToolSection => {
    const { items } = listings[kind]
    return { kind, text: `${TITLES[kind]}${items.length === 0 ? '' : ` ${items.filter(({ state }) => state !== 'off').length}/${items.length} on`}`, isPicked: kind === picked }
  })
  const width = sections.reduce((sum, { text }) => sum + textWidth(text) + SECTION_GAP, -SECTION_GAP)
  return width <= columns ? sections : sections.filter(({ isPicked }) => isPicked)
}

export const pickedItem = (items: readonly ToolItem[], selected: string | null): ToolItem | undefined => items.find(({ id }) => id === selected) ?? items[0]

export const movedItem = (items: readonly ToolItem[], selected: string | null, by: number): string | null => {
  const at = Math.max(0, items.findIndex(({ id }) => id === selected))
  return items[Math.max(0, Math.min(items.length - 1, at + by))]?.id ?? null
}

const itemRow = (item: ToolItem, isPicked: boolean, waiting: string | undefined, columns: number): ToolRow => {
  const room = columns - EDGE
  const hasFrom = room >= ROOMY_NAME + STATUS + FROM
  const nameWidth = Math.max(MIN_NAME, Math.min(MAX_NAME, room - STATUS - (hasFrom ? FROM : 0)))
  const { mark, tone } = MARKS[item.state]
  const status = cut(oneLine(waiting ?? item.status), Math.max(1, Math.min(STATUS - 1, room - nameWidth)))
  return {
    key: `tool-${item.kind}-${item.id}`, itemId: item.id,
    cells: [
      { text: isPicked ? '› ' : '  ', tone: 'accent' },
      { text: mark, tone },
      { text: pad(cut(oneLine(item.name), nameWidth - 1), nameWidth), tone: item.state === 'off' ? 'dim' : 'value' },
      { text: hasFrom ? pad(status, STATUS) : status, tone: waiting !== undefined ? 'accent' : item.state === 'trouble' ? 'alert' : 'dim' },
      ...(hasFrom ? [{ text: cut(oneLine(item.from), FROM), tone: 'dim' as const }] : []),
    ],
  }
}

const CONFIRM = 'Press t again to turn Mochi off, which closes this pane. Press j to leave it on.'
const FOOT_LINES = 3

export type ToolList = {
  readonly view: ToolsView
  readonly listing: Listing
  /** The items the search leaves, in order. */
  readonly shown: readonly ToolItem[]
  /** What a switch under way is doing, by item. */
  readonly waiting: ReadonlyMap<string, string>
}

/** The open section: a line on the whole where there is one, the rows around the picked one, then a line on it. */
export const toolRows = ({ view, listing, shown, waiting }: ToolList, columns: number, budget: number): readonly ToolRow[] => {
  const note = (key: string, text: string, tone: HudTone = 'dim'): ToolRow => ({ key, cells: [{ text: cut(oneLine(text), columns), tone }] })
  if (listing.items.length === 0) return [note('tools-none', listing.note ?? EMPTY[view.section])]
  const picked = pickedItem(shown, view.selected)
  if (picked === undefined) return [note('tools-unmatched', `Nothing matches “${view.query}”. Press / to clear it.`)]
  const tokens = listing.items.reduce((sum, item) => sum + item.tokens, 0)
  const head = view.query !== '' ? `${shown.length} of ${listing.items.length} match “${view.query}”`
    : view.section === 'skills' && tokens > 0 ? `Descriptions use about ${tokens} tokens of memory` : null
  const isConfirming = view.confirming === picked.id
  const advice = isConfirming ? CONFIRM : listing.note ?? picked.fixed
  const heads = head !== null && budget >= 5 ? [note('tools-head', head)] : []
  const left = budget - heads.length - 1
  // What to do is told in full; what an item is about, in one line. The question is asked however small the pane is.
  const feet = advice !== null
    ? wrapWords(oneLine(advice), columns).slice(0, isConfirming ? Math.max(1, left) : Math.min(FOOT_LINES, left)).map((line, at) => note(`tools-foot-${at}`, line, isConfirming ? 'alert' : 'dim'))
    : picked.about !== '' && budget >= 3 ? [note('tools-foot-0', picked.about)] : []
  const room = Math.max(1, budget - heads.length - feet.length)
  const start = Math.max(0, Math.min(shown.length - room, shown.indexOf(picked) - Math.floor(room / 2)))
  const rows = shown.slice(start, start + room).map(item => itemRow(item, item === picked, waiting.get(`${item.kind}:${item.id}`), columns))
  return (isConfirming && budget < 2 ? feet : [...heads, ...rows, ...feet]).slice(0, Math.max(1, budget))
}
