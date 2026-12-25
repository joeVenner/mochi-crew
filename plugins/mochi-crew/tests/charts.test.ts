import { describe, expect, test } from 'claude-code/testing'

import { mergeCells, percentColumns, pips, resultStrip, shareBar, sparkline } from '../hooks/charts'
import type { HudCell, Share, TurnResult } from '../hooks/charts'

const textOf = (cells: readonly HudCell[]): string => cells.map(cell => cell.text).join('')
const toneAt = (cells: readonly HudCell[], index: number): string | undefined =>
  cells.flatMap(cell => [...cell.text].map(() => cell.tone))[index]
const shares = (...values: readonly number[]): readonly Share[] =>
  values.map((value, index) => ({ value, glyph: String(index), tone: 'accent' }))
const WIDTHS = [-3, 0, 1, 2, 5, 8, 40] as const
const SERIES: readonly (readonly number[])[] = [[], [0], [0, 0, 0], [7], [1e15, 1], [101, 250, -5], Array.from({ length: 100 }, (_, i) => i)]

describe('mergeCells', () => {
  test('joins neighbors of one tone and keeps order', async () => {
    const merged = mergeCells([{ text: 'a', tone: 'dim' }, { text: 'b', tone: 'dim' }, { text: 'c', tone: 'accent' }, { text: 'd', tone: 'dim' }])
    expect(merged).toEqual([{ text: 'ab', tone: 'dim' }, { text: 'c', tone: 'accent' }, { text: 'd', tone: 'dim' }])
    expect(mergeCells([])).toEqual([])
  })
})

describe('charts never exceed their width', () => {
  test('sparkline, percentColumns and resultStrip over every series and width', async () => {
    for (const values of SERIES) {
      for (const width of WIDTHS) {
        const expected = Math.max(0, Math.min(width, values.length))
        expect(textOf(sparkline(values, width))).toHaveLength(expected)
        const rows = percentColumns(values, width, 3, 80)
        expect(rows).toHaveLength(3)
        for (const row of rows) expect(textOf(row)).toHaveLength(expected)
        const results: readonly TurnResult[] = values.map(value => ({ outcome: 'answer', hasShipped: value > 0 }))
        expect(textOf(resultStrip(results, width))).toHaveLength(expected)
      }
    }
  })
})

describe('sparkline', () => {
  test('zeros are a dim baseline and the tallest bar stops short of full', async () => {
    expect(sparkline([0, 0, 0], 10)).toEqual([{ text: '▁▁▁', tone: 'track' }])
    expect(sparkline([7], 10)).toEqual([{ text: '▇', tone: 'accent' }])
    expect(textOf(sparkline([1e15, 1, 0], 10))).toBe('▇▁▁')
    expect(toneAt(sparkline([1e15, 1, 0], 10), 1)).toBe('accent')
    expect(sparkline([], 10)).toEqual([])
  })

  test('keeps the newest values, scaled to those shown', async () => {
    expect(textOf(sparkline([1000, 1, 2], 2))).toBe('▄▇')
  })
})

describe('percentColumns', () => {
  test('a fixed 0 to 100 scale, top row first, with a sliver for zero', async () => {
    const rows = percentColumns([0, 50, 100], 10, 2, 80)
    expect(rows.map(textOf)).toEqual(['  █', '▁██'])
  })

  test('over 100 and below 0 clamp; the alert tone starts at the threshold', async () => {
    const rows = percentColumns([250, -5, 80, 79], 10, 2, 80)
    const bottom = rows[1] ?? []
    expect(textOf(rows[0] ?? [])[0]).toBe('█')
    expect(textOf(bottom)[1]).toBe('▁')
    expect([0, 2, 3].map(index => toneAt(bottom, index))).toEqual(['alert', 'alert', 'accent'])
  })
})

describe('shareBar', () => {
  test('nothing for an empty or zero whole, or no room', async () => {
    expect(shareBar([], 10)).toEqual([])
    expect(shareBar(shares(0, 0), 10)).toEqual([])
    expect(shareBar(shares(-4, 0), 10)).toEqual([])
    expect(shareBar(shares(1, 2), 0)).toEqual([])
    expect(shareBar(shares(1, 2), -1)).toEqual([])
  })

  test('a single part, huge or not, fills the bar; zero parts take nothing', async () => {
    expect(textOf(shareBar(shares(3), 12))).toBe('0'.repeat(12))
    expect(textOf(shareBar(shares(0, 1e15, 0), 12))).toBe('1'.repeat(12))
  })

  test('tiny parts keep a cell each, taken from the largest', async () => {
    expect(textOf(shareBar(shares(1e9, 1, 1, 1), 8))).toBe('00000123')
  })

  test('the meter case, three parts from 8 to 40 cells, totals exactly the width', async () => {
    for (const values of [[1, 1, 1], [910, 60, 30], [1e9, 1, 1], [1, 1e9, 1e9], [5, 0, 5]]) {
      for (let width = 8; width <= 40; width += 1) expect(textOf(shareBar(shares(...values), width))).toHaveLength(width)
    }
  })

  test('several parts whose minimum cells overrun still total exactly the width', async () => {
    expect(textOf(shareBar(shares(10, 10, 1, 1, 1), 5))).toHaveLength(5)
    expect(textOf(shareBar(shares(1, 1, 1, 1, 1, 1), 9))).toHaveLength(9)
  })

  test('a width smaller than the number of parts totals exactly the width', async () => {
    expect(textOf(shareBar(shares(1, 1, 1), 2))).toHaveLength(2)
    expect(textOf(shareBar(shares(1, 1, 1), 1))).toHaveLength(1)
    expect(textOf(shareBar(shares(10, 10, 1, 1, 1), 4))).toHaveLength(4)
  })
})

describe('pips', () => {
  test('filled then empty, none, all, and nothing to earn', async () => {
    expect(textOf(pips(2, 5))).toBe('◆◆◇◇◇')
    expect(pips(0, 3)).toEqual([{ text: '◇◇◇', tone: 'dim' }])
    expect(pips(3, 3)).toEqual([{ text: '◆◆◆', tone: 'accent' }])
    expect(textOf(pips(99, 3))).toBe('◆◆◆')
    expect(pips(0, 0)).toEqual([])
  })
})

describe('resultStrip', () => {
  test('one shape per outcome, newest kept', async () => {
    const results: readonly TurnResult[] = [
      { outcome: 'answer', hasShipped: true },
      { outcome: 'answer', hasShipped: false },
      { outcome: 'aborted', hasShipped: true },
      { outcome: 'refusal', hasShipped: false },
      { outcome: 'error', hasShipped: false },
    ]
    expect(textOf(resultStrip(results, 10))).toBe('■□–××')
    expect(textOf(resultStrip(results, 2))).toBe('××')
    expect(resultStrip([], 10)).toEqual([])
  })
})
