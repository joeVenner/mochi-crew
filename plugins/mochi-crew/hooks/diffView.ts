import type { DiffView } from '../types'
import { fileName } from './mascot'
import { hunkText, parseHunks, type Hunk, type HunkLine } from './tutorCode'

/** What the pane shows of one screenful: a diff `<Code>` can parse, and the first line's place in the whole. */
export type DiffPage = { readonly source: string; readonly start: number }

/** Rows the drawing spends between two hunks. */
const HUNK_GAP = 1
/** A hunk starts on a page only with room for this many of its lines, or all of them. */
const MIN_HUNK_ROWS = 3

/** `git ls-files` arguments naming which of `paths` are new to git and not ignored. */
export const newFilesArgs = (paths: readonly string[]): readonly string[] =>
  ['ls-files', '--others', '--exclude-standard', '-z', '--', ...paths.map(path => `:(literal)${path}`)]

/** A new file's text as a diff that adds every line; '' for an empty file. */
export const newFileDiff = (text: string): string => {
  if (text === '') return ''
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/)
  return [`@@ -0,0 +1,${lines.length} @@`, ...lines.map(line => `+${line}`)].join('\n')
}

/** How many diff lines a text holds, to tell whether masking had to cut it. */
export const countDiffLines = (diff: string): number => parseHunks(diff).reduce((sum, hunk) => sum + hunk.lines.length, 0)

/** A diff cut into pages of at most `rows` rows, small hunks sharing one. */
export const diffPages = (hunks: readonly Hunk[], rows: number): readonly DiffPage[] => {
  const room = Math.max(1, rows)
  const pages: DiffPage[] = []
  let parts: string[] = []
  let used = 0
  let start = 0
  let at = 0
  const close = (): void => {
    if (parts.length > 0) pages.push({ source: parts.join('\n'), start })
    parts = []
    used = 0
    start = at
  }
  for (const { lines } of hunks) {
    let rest: readonly HunkLine[] = lines
    while (rest.length > 0) {
      const gap = parts.length === 0 ? 0 : HUNK_GAP
      if (parts.length > 0 && room - used - gap < Math.min(MIN_HUNK_ROWS, rest.length)) {
        close()
        continue
      }
      const taken = rest.slice(0, room - used - gap)
      parts.push(hunkText(taken))
      used += gap + taken.length
      at += taken.length
      rest = rest.slice(taken.length)
    }
  }
  close()
  return pages
}

/** The page holding a line, so a resized pane stays at the same place; the last one past the end. */
export const pageOf = (pages: readonly DiffPage[], line: number): number =>
  Math.max(0, pages.findLastIndex(page => page.start <= line))

/** The line a page forward or back from the current one starts at; the same line at either end. */
export const turnedLine = (pages: readonly DiffPage[], line: number, by: number): number => pages[pageOf(pages, line) + by]?.start ?? line

/** What stands in for the code while there is none. */
export const diffNotice = ({ source, file, problem }: DiffView): string => {
  if (source === null) return 'reading…'
  if (problem === 'git') return 'Git could not read the changes. A project needs one commit first.'
  if (file === null) return 'No changes to show.'
  return problem === 'unreadable' ? 'Not shown: over 200 KB, a link, or not readable.' : 'No text to show: empty, binary, or only its mode changed.'
}

/** The file after the shown one, round to the first; undefined with nothing to show. */
export const nextFile = ({ files, file }: DiffView): string | undefined =>
  files[(files.indexOf(file ?? '') + 1) % Math.max(1, files.length)]

/** The words above the code: the file and its folder, then where the reader is and what is left out. */
export const diffHeading = (view: DiffView, hunks: readonly Hunk[], page: number, pageCount: number): { readonly name: string; readonly folder: string; readonly added: number; readonly removed: number; readonly place: string } => {
  const file = view.file ?? ''
  const name = fileName(file)
  const lines = hunks.flatMap(hunk => hunk.lines)
  const notes = [
    ...(view.files.length > 1 ? [`file ${view.files.indexOf(file) + 1} of ${view.files.length}`] : []),
    ...(pageCount > 1 ? [`page ${page + 1} of ${pageCount}`] : []),
    ...(view.isCut ? ['long, so the end is cut'] : []),
    ...(view.hiddenCount > 0 ? [`${view.hiddenCount} left out`] : []),
  ]
  return {
    name,
    folder: file.slice(0, Math.max(0, file.length - name.length - 1)),
    added: lines.filter(line => line.marker === '+').length,
    removed: lines.filter(line => line.marker === '-').length,
    place: notes.join(' · '),
  }
}
