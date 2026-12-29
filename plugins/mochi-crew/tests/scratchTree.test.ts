import { describe, expect, test } from 'claude-code/testing'

import type { ScratchDisk, ScratchEntry, ScratchItem, ScratchRow, UsedPath } from '../hooks/scratchTree'
import { EMPTY_DISK, formatAge, isTempPath, movedPath, pickedItem, plainPath, scratchItems, scratchRows, tempPathsIn, withUsed } from '../hooks/scratchTree'
import { textWidth } from '../hooks/textWidth'

const ROOT = '/tmp/session/scratchpad'
const entry = (name: string, over: Partial<ScratchEntry> = {}): ScratchEntry => ({ name, kind: 'file', size: 10, mtimeMs: 1000, isLink: false, ...over })
const dir = (name: string, mtimeMs = 1000): ScratchEntry => entry(name, { kind: 'dir', size: 0, mtimeMs })
const used = (path: string, over: Partial<UsedPath> = {}): UsedPath => ({ path, who: 'claude', at: 1, entry: entry(path), ...over })
const diskOf = (folders: Readonly<Record<string, readonly ScratchEntry[]>>, list: readonly UsedPath[] = [], root: string | null = ROOT): ScratchDisk => ({ root, folders: new Map(Object.entries(folders)), used: list })
const pathsOf = (items: readonly ScratchItem[]): readonly string[] => items.map(item => item.path)
const lineOf = (row: ScratchRow): string => row.cells.map(cell => cell.text).join('')
const item = (path: string): ScratchItem => ({ path, entry: entry(path), depth: 0, isOpen: false, who: null, isGone: false, label: path })

describe('tempPathsIn', () => {
  test('finds bare, quoted, redirected and assigned temp paths, once each', async () => {
    expect(tempPathsIn(`cat /tmp/a '/tmp/b' "/tmp/c" >/tmp/d 2>>/tmp/e </tmp/f; OUT=/tmp/g ls /tmp/a`)).toEqual(['/tmp/a', '/tmp/b', '/tmp/c', '/tmp/d', '/tmp/e', '/tmp/f', '/tmp/g'])
    expect(tempPathsIn('ls /var/folders/ab/T/x')).toEqual(['/var/folders/ab/T/x'])
  })

  test('the /private spelling is the same path', async () => {
    expect(tempPathsIn('ls /private/tmp/a /tmp/a /private/var/folders/x/y')).toEqual(['/tmp/a', '/var/folders/x/y'])
  })

  test('trailing punctuation and slashes are dropped', async () => {
    expect(tempPathsIn('see /tmp/a.txt. Then /tmp/b! and /tmp/dir/, or (/tmp/c):')).toEqual(['/tmp/a.txt', '/tmp/b', '/tmp/dir', '/tmp/c'])
  })

  test('a path that goes on with a variable or a pattern is not known whole', async () => {
    for (const command of ['rm /tmp/pre-$ID', 'ls /tmp/a/*', 'ls /tmp/a?.log', 'ls /tmp/a{1,2}', 'ls /tmp/a[0-9]', 'cat /tmp/my\\ file', 'ls /tmp/x/${NAME}']) {
      expect(tempPathsIn(command)).toEqual([])
    }
  })

  test('.. is not followed', async () => {
    expect(tempPathsIn('cat /tmp/a/../etc /tmp/../Users/x')).toEqual([])
  })

  test('.. at the end of a path is not followed either', async () => {
    expect(tempPathsIn('ls /tmp/a/b/..')).toEqual([])
  })

  test('the temp folders themselves are not listed', async () => {
    expect(tempPathsIn('cd /tmp && ls /tmp/ /private/tmp/ /var/folders/ /tmp/. /private/tmp')).toEqual([])
  })

  test('URLs and project paths that only contain /tmp/ are left out', async () => {
    for (const text of ['curl http://x.test/tmp/a', 'curl http://localhost:3000/tmp/a', 'cat file:///x/tmp/a', 'cat /Users/x/project/tmp/a', 'cat ./tmp/a tmp/b ~/tmp/c', 'cat $HOME/tmp/a', 'ls /private/tmpfoo/a']) {
      expect(tempPathsIn(text)).toEqual([])
    }
  })

  test('a path under a braced variable or a substitution is not a temp path', async () => {
    expect(tempPathsIn('ls ${PROJECT}/tmp/cache $(pwd)/tmp/out')).toEqual([])
  })

  test('huge input does not throw, and only its start is searched', async () => {
    expect(tempPathsIn(`/tmp/first ${'x'.repeat(2_000_000)} /tmp/last`)).toEqual(['/tmp/first'])
    expect(tempPathsIn(`/tmp/${'a/'.repeat(500_000)}`)).toHaveLength(1)
    expect(tempPathsIn('/tmp/x '.repeat(100_000))).toEqual(['/tmp/x'])
  })
})

describe('plainPath and isTempPath', () => {
  test('plainPath drops /private and trailing slashes only', async () => {
    expect(['/private/tmp/a/', '/private/var/folders/x', '/private/etc/a', '/Users/private/tmp', '/tmp///'].map(plainPath)).toEqual(['/tmp/a', '/var/folders/x', '/private/etc/a', '/Users/private/tmp', '/tmp'])
  })

  test('temp folders and the scratchpad pass, anything else does not', async () => {
    expect([isTempPath('/private/tmp/a', null), isTempPath('/var/folders/x/y', null), isTempPath('/work/pad/a', '/work/pad'), isTempPath('/work/pad', '/work/pad')]).toEqual([true, true, true, true])
    for (const path of ['/tmp', '/private/tmp', '/Users/x/.ssh/id_rsa', '/tmp/a/../../etc', '/work/padded/a', '/etc/tmp/a']) expect(isTempPath(path, '/work/pad')).toBe(false)
  })
})

describe('withUsed', () => {
  test('the newest use comes first, a path held once', async () => {
    const list = withUsed(withUsed(withUsed([], used('/tmp/a')), used('/tmp/b')), used('/tmp/a', { who: 'tester' }))
    expect(list.map(one => [one.path, one.who])).toEqual([['/tmp/a', 'tester'], ['/tmp/b', 'claude']])
  })

  test('no more than 200 are kept, the oldest dropped', async () => {
    const list = Array.from({ length: 250 }, (_, i) => used(`/tmp/f${i}`)).reduce(withUsed, [] as readonly UsedPath[])
    expect(list).toHaveLength(200)
    expect([list[0]?.path, list.at(-1)?.path]).toEqual(['/tmp/f249', '/tmp/f50'])
  })
})

describe('scratchItems', () => {
  const disk = diskOf(
    { [ROOT]: [entry('old', { mtimeMs: 1 }), dir('probe', 50), entry('new', { mtimeMs: 100 })], [`${ROOT}/probe`]: [dir('deep', 2), entry('run.ts', { mtimeMs: 9 })], [`${ROOT}/probe/deep`]: [entry('x')] },
    [used(`${ROOT}/probe/run.ts`, { who: 'tester' }), used('/tmp/export.csv'), used('/tmp/old.log', { entry: null })],
  )

  test('newest first, open folders nested under their row', async () => {
    const closed = scratchItems(disk, [])
    expect(pathsOf(closed.tree)).toEqual([`${ROOT}/new`, `${ROOT}/probe`, `${ROOT}/old`])
    const { tree } = scratchItems(disk, [`${ROOT}/probe`, `${ROOT}/probe/deep`])
    expect(tree.map(one => [one.label, one.depth, one.isOpen])).toEqual([['new', 0, false], ['probe', 0, true], ['run.ts', 1, false], ['deep', 1, true], ['x', 2, false], ['old', 0, false]])
    expect(tree.find(one => one.label === 'run.ts')?.who).toBe('tester')
  })

  test('what lies under the scratchpad is not repeated in "also used"', async () => {
    const { others } = scratchItems({ ...disk, used: [used(ROOT), ...disk.used, used(`${ROOT}-other/a`)] }, [])
    expect(pathsOf(others)).toEqual(['/tmp/export.csv', '/tmp/old.log', `${ROOT}-other/a`])
    expect(others.map(one => one.isGone)).toEqual([false, true, false])
  })

  test('without a scratchpad every path is "also used"', async () => {
    const all = scratchItems({ ...EMPTY_DISK, used: [used(`${ROOT}/a`)] }, [])
    expect([all.tree.length, all.others.length]).toEqual([0, 1])
  })

  test('a folder used beside a file in it shows each path once, so the keys reach the last line', async () => {
    const nested = diskOf({ '/tmp/probe': [entry('run.ts', { mtimeMs: 9 }), entry('z.log', { mtimeMs: 1 })] }, [used('/tmp/probe', { entry: dir('/tmp/probe') }), used('/tmp/probe/run.ts'), used('/tmp/last')], null)
    const { others } = scratchItems(nested, ['/tmp/probe'])
    expect(new Set(pathsOf(others)).size).toBe(others.length)
    let selected: string | null = null
    for (let step = 0; step < 10; step += 1) selected = movedPath(others, selected, 1)
    expect(selected).toBe(others.at(-1)?.path)
  })
})

describe('picking', () => {
  const items = ['a', 'b', 'c'].map(item)

  test('moving stops at both ends, and an unknown pick counts from the first', async () => {
    expect([movedPath(items, 'a', -1), movedPath(items, 'a', 1), movedPath(items, 'c', 1), movedPath(items, null, 1), movedPath(items, 'gone', -1), movedPath([], 'a', 1)]).toEqual(['a', 'b', 'c', 'b', 'a', null])
  })

  test('the picked item falls back to the first', async () => {
    expect([pickedItem(items, 'b')?.path, pickedItem(items, null)?.path, pickedItem(items, 'gone')?.path, pickedItem([], 'a')]).toEqual(['b', 'a', 'a', undefined])
  })

  test('ages step through seconds, minutes, hours and days', async () => {
    expect([-5, 0, 59_999, 60_000, 3_599_999, 3_600_000, 86_399_999, 86_400_000].map(formatAge)).toEqual(['0s', '0s', '59s', '1m', '59m', '1h', '23h', '1d'])
  })
})

describe('scratchRows', () => {
  const names = ['短い名前のファイル'.repeat(8), `bad\u0007\u001b[31m\n\tname\u202e`, '😀'.repeat(40), 'x'.repeat(200)]
  const deep = Array.from({ length: 12 }, (_, i) => `${ROOT}${'/d'.repeat(i + 1)}`)
  const wide = diskOf(
    {
      [ROOT]: [dir('d'), ...names.map(name => entry(name, { size: 999_999_999, mtimeMs: 1 })), entry('link', { kind: 'other', isLink: true })],
      ...Object.fromEntries(deep.map((path, i) => [path, i === deep.length - 1 ? names.map(name => entry(name)) : [dir('d')]])),
    },
    [used(`/tmp/${'長'.repeat(90)}`, { who: 'a-very-long-subagent-role-名前名前' }), used('/tmp/gone', { entry: null })],
  )

  test('every file and folder row fits from 36 to 120 columns, on one line', async () => {
    for (let columns = 36; columns <= 120; columns += 1) {
      for (const row of scratchRows(wide, deep, null, columns, 200, 5_000_000_000).filter(one => one.path !== undefined)) {
        const line = lineOf(row)
        expect(textWidth(line)).toBeLessThanOrEqual(columns)
        expect(line).not.toMatch(/[\u0000-\u001f\u202e]/)
      }
    }
  })

  test('gone and link rows say so, and who is left out of a narrow pane', async () => {
    const rows = scratchRows(wide, [], null, 80, 100, 61_000)
    expect(lineOf(rows.find(row => row.path === '/tmp/gone') as ScratchRow)).toMatch(/\/tmp\/gone +gone +claude/)
    expect(lineOf(rows.find(row => row.path === `${ROOT}/link`) as ScratchRow)).toContain(' link ')
    const narrow = scratchRows(wide, [], null, 55, 100, 61_000).map(lineOf).join('\n')
    expect(narrow).not.toContain('claude')
  })

  test('a long path keeps its end', async () => {
    const [, , row] = scratchRows(diskOf({}, [used(`/tmp/${'a/'.repeat(60)}final.txt`)], null), [], null, 60, 10, 0)
    expect(lineOf(row as ScratchRow)).toContain('…')
    expect(lineOf(row as ScratchRow)).toContain('final.txt')
  })

  test('the head counts what is here and elsewhere', async () => {
    const head = lineOf(scratchRows(diskOf({ [ROOT]: [entry('a', { size: 1500 })] }, [used('/tmp/b'), used(`${ROOT}/a`)]), [], null, 80, 10, 0)[0] as ScratchRow)
    expect(head).toContain('1 here · 1.5k in files · 1 elsewhere')
    expect(lineOf(scratchRows(diskOf({ [ROOT]: [] }), [], null, 80, 10, 0)[0] as ScratchRow)).toContain('empty')
    expect(lineOf(scratchRows(EMPTY_DISK, [], null, 80, 10, 0)[0] as ScratchRow)).toContain('no scratchpad in this session')
  })

  const many = diskOf({ [ROOT]: Array.from({ length: 30 }, (_, i) => entry(`f${String(i).padStart(2, '0')}`, { mtimeMs: 100 - i })) })

  test('the window follows the pick and stays within the budget', async () => {
    for (const at of [0, 1, 15, 28, 29]) {
      const rows = scratchRows(many, [], `${ROOT}/f${String(at).padStart(2, '0')}`, 80, 8, 200)
      expect(rows).toHaveLength(8)
      expect(rows[0]?.key).toBe('scratch-head')
      expect(rows.filter(row => row.cells[0]?.text === '› ').map(row => row.path)).toEqual([`${ROOT}/f${String(at).padStart(2, '0')}`])
    }
  })

  test('a budget of 1 shows the picked line, of 2 the head too', async () => {
    const pick = `${ROOT}/f20`
    expect(scratchRows(many, [], pick, 80, 1, 200).map(row => row.path)).toEqual([pick])
    expect(scratchRows(many, [], pick, 80, 2, 200).map(row => row.key)).toEqual(['scratch-head', `scratch-${pick}`])
    expect(scratchRows(EMPTY_DISK, [], null, 80, 1, 0).map(row => row.key)).toEqual(['scratch-head'])
    expect(scratchRows(EMPTY_DISK, [], null, 80, 2, 0).map(row => row.key)).toEqual(['scratch-head', 'scratch-empty'])
  })
})
