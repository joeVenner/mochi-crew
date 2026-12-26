import { describe, expect, test } from 'claude-code/testing'
import type { DiffView } from '../types'
import { countDiffLines, diffHeading, diffPages, newFileDiff, newFilesArgs, nextFile, pageOf } from '../hooks/diffView'
import { parseHunks } from '../hooks/tutorCode'

const added = (count: number, from = 1): string =>
  [`@@ -${from},0 +${from + 1},${count} @@`, ...Array.from({ length: count }, (_, i) => `+line ${from}.${i}`)].join('\n')
const view = (over: Partial<DiffView> = {}): DiffView => ({ files: ['a.ts', 'src/b.ts'], file: 'src/b.ts', source: '', isCut: false, problem: null, hiddenCount: 0, line: 0, ...over })

describe('diffPages', () => {
  test('every line is shown once, in order, on pages that fit and still parse', async () => {
    const hunks = parseHunks([added(2, 1), added(30, 10), added(1, 60), added(7, 90)].join('\n'))
    const all = hunks.flatMap(hunk => hunk.lines)
    for (let rows = 1; rows <= 45; rows += 1) {
      const pages = diffPages(hunks, rows)
      const parsed = pages.map(page => parseHunks(page.source))
      expect(parsed.flat(1).flatMap(hunk => hunk.lines)).toEqual(all)
      parsed.forEach((held, index) => {
        const lines = held.reduce((sum, hunk) => sum + hunk.lines.length, 0)
        expect(lines + held.length - 1).toBeLessThanOrEqual(rows)
        expect(pages[index]?.start).toBe(parsed.slice(0, index).flat().reduce((sum, hunk) => sum + hunk.lines.length, 0))
      })
    }
  })

  test('nothing to page, and no rows, are both safe', async () => {
    expect(diffPages([], 10)).toEqual([])
    expect(diffPages(parseHunks(added(2)), 0)).toHaveLength(2)
    expect(pageOf([], 5)).toBe(0)
  })

  test('a line keeps its page when the pane is resized, and one past the end is on the last', async () => {
    const pages = diffPages(parseHunks(added(30)), 10)
    expect([0, 9, 10, 29, 500].map(line => pageOf(pages, line))).toEqual([0, 0, 1, 2, 2])
  })
})

describe('new files', () => {
  test('a new file reads as a diff that adds each line', async () => {
    expect(newFileDiff('one\ntwo\n')).toBe('@@ -0,0 +1,2 @@\n+one\n+two')
    expect(newFileDiff('one\r\n\r\ntwo')).toBe('@@ -0,0 +1,3 @@\n+one\n+\n+two')
    expect(newFileDiff('')).toBe('')
    expect(countDiffLines(newFileDiff('a\n@@ -1 +1 @@\nb'))).toBe(3)
  })

  test('names reach git literally, after --', async () => {
    expect(newFilesArgs(['-x', '*.ts']).slice(-3)).toEqual(['--', ':(literal)-x', ':(literal)*.ts'])
  })
})

describe('what the heading says', () => {
  test('next goes round, and starts at the first when the file is gone', async () => {
    expect(nextFile(view())).toBe('a.ts')
    expect(nextFile(view({ file: 'a.ts' }))).toBe('src/b.ts')
    expect(nextFile(view({ file: 'gone.ts' }))).toBe('a.ts')
    expect(nextFile(view({ files: [], file: null }))).toBeUndefined()
  })

  test('the file, its counts, the place and what is missing', async () => {
    const hunks = parseHunks('@@ -1,2 +1,2 @@\n-old\n+new\n same')
    expect(diffHeading(view({ isCut: true, hiddenCount: 2 }), hunks, 0, 3)).toEqual({
      name: 'b.ts', folder: 'src', added: 1, removed: 1, place: 'file 2 of 2 · page 1 of 3 · long, so the end is cut · 2 left out',
    })
    expect(diffHeading(view({ files: ['a.ts'], file: 'a.ts' }), hunks, 0, 1)).toMatchObject({ name: 'a.ts', folder: '', place: '' })
  })
})
