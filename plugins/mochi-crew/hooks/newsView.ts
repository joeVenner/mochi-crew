import type { HudCell, HudTone } from './charts'
import { safeText } from './fileTree'
import { gutter } from './hud'
import type { DocsSection, NewsEntry, NewsFilter, NewsKind, Release } from './newsParse'
import { commandOf } from './newsParse'
import { textWidth, wrapText } from './textWidth'

/** One drawn line of the tab; `entryId` makes it a row that opens its entry. */
export type NewsRow = { readonly key: string; readonly cells: readonly HudCell[]; readonly entryId?: string }

/** Something asked for from outside, as far as it got. */
export type Asked<T> = { readonly state: 'loading' } | { readonly state: 'failed'; readonly why: string } | { readonly state: 'ready'; readonly value: T }

const KIND = 9
const VERSION = 10
const TONES: Readonly<Record<NewsKind, HudTone>> = { new: 'good', changed: 'accent', removed: 'alert', better: 'value', fixed: 'dim' }

const cut = (text: string, width: number): string => (textWidth(text) <= width ? text : width <= 1 ? '…' : `${wrapText(text, width - 1)[0] ?? ''}…`)
const pad = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - textWidth(text)))
const plain = (text: string): string => safeText(text.replace(/`/g, ''))

/** Wraps at spaces; only a word wider than the line is split. */
export const wrapWords = (text: string, width: number): readonly string[] => {
  const indent = /^ */.exec(text)?.[0].slice(0, Math.max(0, width - 10)) ?? ''
  const lines: string[] = []
  let line = indent
  for (const word of text.trim().split(/ +/).flatMap(one => (textWidth(one) > width - indent.length ? wrapText(one, width - indent.length) : [one]))) {
    const joined = line === indent ? indent + word : `${line} ${word}`
    if (textWidth(joined) > width && line !== indent) {
      lines.push(line)
      line = indent + word
    } else line = joined
  }
  return [...lines, line]
}

const note = (key: string, text: string, tone: HudTone = 'dim'): NewsRow => ({ key, cells: [{ text, tone }] })

export type NewsList = {
  readonly releases: readonly Release[]
  readonly entries: readonly NewsEntry[]
  readonly filter: NewsFilter
  readonly selected: string | null
  /** The version read up to, when known. */
  readonly seen: string | null
}

/** The picked entry, or the first. */
export const pickedEntry = (entries: readonly NewsEntry[], selected: string | null): NewsEntry | undefined => entries.find(({ id }) => id === selected) ?? entries[0]

export const movedEntry = (entries: readonly NewsEntry[], selected: string | null, by: number): string | null => {
  const at = Math.max(0, entries.findIndex(({ id }) => id === selected))
  return entries[Math.max(0, Math.min(entries.length - 1, at + by))]?.id ?? null
}

const headOf = ({ releases, entries, filter }: NewsList): NewsRow => {
  const [newest, oldest] = [releases[0]?.version ?? '', releases.at(-1)?.version ?? '']
  const hidden = releases.reduce((sum, release) => sum + release.entries.length, 0) - entries.length
  return {
    key: 'news-head',
    cells: [
      { text: gutter('news'), tone: 'label' },
      { text: newest === oldest ? newest : `${oldest} → ${newest}`, tone: 'value' },
      { text: ` · ${entries.length} ${entries.length === 1 ? { highlights: 'highlight', fixes: 'fix', all: 'change' }[filter] : filter === 'all' ? 'changes' : filter}`, tone: 'accent' },
      { text: hidden > 0 ? ` · ${hidden} not shown` : '', tone: 'dim' },
    ],
  }
}

const entryRow = (entry: NewsEntry, isPicked: boolean, columns: number): NewsRow => {
  const room = Math.max(8, columns - 2 - KIND - VERSION)
  const title = cut(`${entry.area === null ? '' : `${plain(entry.area)}: `}${plain(entry.title)}`, room)
  return {
    key: `news-${entry.id}`,
    entryId: entry.id,
    cells: [
      { text: isPicked ? '› ' : '  ', tone: 'accent' },
      { text: pad(entry.kind, KIND), tone: TONES[entry.kind] },
      { text: pad(title, room), tone: 'value' },
      { text: entry.version.padStart(VERSION), tone: 'dim' },
    ],
  }
}

/** The list: a line of totals, then the entries that fit around the picked one. */
export const newsListRows = (list: NewsList, columns: number, budget: number): readonly NewsRow[] => {
  const { releases, entries, selected, seen } = list
  if (releases.length === 0) return [note('news-none', seen === null ? 'The changelog names no changes yet.' : `You have read everything up to ${seen}. Press a for earlier releases.`)]
  if (entries.length === 0) return [headOf(list), note('news-empty', 'Nothing here for your setup. Press f to see the rest.')].slice(0, Math.max(1, budget))
  const room = Math.max(1, budget - 1)
  const picked = pickedEntry(entries, selected)
  const at = entries.findIndex(({ id }) => id === picked?.id)
  const start = Math.max(0, Math.min(entries.length - room, at - Math.floor(room / 2)))
  const rows = entries.slice(start, start + room).map(entry => entryRow(entry, entry.id === picked?.id, columns))
  return budget < 2 ? rows : [headOf(list), ...rows]
}

type Section = { readonly title: string; readonly text: string; readonly tone?: HudTone }

const sectionRows = (sections: readonly Section[], width: number): readonly NewsRow[] => sections.flatMap(({ title, text, tone = 'value' }, at): readonly NewsRow[] => [
  ...(at === 0 ? [] : [note(`n${at}-gap`, ' ')]),
  ...(title === '' ? [] : [note(`n${at}`, title, 'accent')]),
  ...text.split('\n').flatMap(line => wrapWords(safeText(line.replace(/\t/g, '  ')), Math.max(16, width))).map((line, index) => note(`n${at}-${index}`, line === '' ? ' ' : line, tone)),
])

const explained = (asked: Asked<string> | undefined, model: string): readonly Section[] =>
  asked === undefined ? []
    : asked.state === 'loading' ? [{ title: 'explained', text: `Asking ${model}…`, tone: 'dim' }]
      : asked.state === 'failed' ? [{ title: 'explained', text: asked.why, tone: 'dim' }]
        : [{ title: `explained by ${model}`, text: asked.value }]

const documented = (asked: Asked<DocsSection | null> | undefined): readonly Section[] =>
  asked === undefined ? []
    : asked.state === 'loading' ? [{ title: 'docs', text: 'Looking in the Claude Code docs…', tone: 'dim' }]
      : asked.state === 'failed' ? [{ title: 'docs', text: asked.why, tone: 'dim' }]
        : asked.value === null ? [{ title: 'docs', text: 'The docs have no section on this.', tone: 'dim' }]
          : [{ title: `closest in the docs · ${safeText(asked.value.title)}`, text: `${asked.value.text}\n\n${asked.value.url}` }]

/** An open entry: its own words, the explanation, then the closest documentation. */
export const entryLines = (entry: NewsEntry, explanation: Asked<string> | undefined, docs: Asked<DocsSection | null> | undefined, model: string, width: number): readonly NewsRow[] => {
  const command = commandOf(entry)
  return sectionRows([
    { title: `${entry.kind} in ${entry.version}${entry.area === null ? '' : ` · ${plain(entry.area)}`}`, text: `${entry.text.replace(/`/g, '')}${command === null ? '' : `\n\nt puts ${command} in your prompt, without sending it.`}` },
    ...explained(explanation, model),
    ...documented(docs),
  ], width)
}

export const summaryLines = (asked: Asked<string> | undefined, count: number, model: string, width: number): readonly NewsRow[] =>
  asked?.state === 'ready'
    ? sectionRows([{ title: `the main changes, by ${model} from ${count} entries`, text: asked.value.replace(/\n(?!\n)/g, '\n\n').replace(/\n{3,}/g, '\n\n') }], width)
    : sectionRows([{ title: 'the main changes', text: asked?.state === 'failed' ? asked.why : `Asking ${model} about ${count} entries…`, tone: 'dim' }], width)
