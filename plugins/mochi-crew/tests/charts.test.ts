import { describe, expect, test } from 'claude-code/testing'

import { RESULT_MARKS, mergeCells, newest, percentLine, pips, resultKind, resultStrip, sparkline } from '../hooks/charts'
import type { HudCell, TurnResult } from '../hooks/charts'

const textOf = (cells: readonly HudCell[]): string => cells.map(cell => cell.text).join('')
const toneAt = (cells: readonly HudCell[], index: number): string | undefined =>
  cells.flatMap(cell => [...cell.text].map(() => cell.tone))[index]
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
  test('sparkline, percentLine and resultStrip over every series and width', async () => {
    for (const values of SERIES) {
      for (const width of WIDTHS) {
        const expected = Math.max(0, Math.min(width, values.length))
        expect(textOf(sparkline(values, width))).toHaveLength(expected)
        expect(textOf(percentLine(values, width, 80))).toHaveLength(expected)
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

describe('newest', () => {
  test('keeps the last values, none for no or negative width', async () => {
    expect(newest([1, 2, 3], 2)).toEqual([2, 3])
    expect(newest([1, 2], 9)).toEqual([1, 2])
    expect(newest([1, 2], 0)).toEqual([])
    expect(newest([1, 2], -3)).toEqual([])
    expect(newest([], 4)).toEqual([])
  })
})

describe('percentLine', () => {
  test('a fixed 0 to 100 scale, clamped, never the full cell', async () => {
    expect(textOf(percentLine([0, 50, 100], 10, 80))).toBe('▁▄▇')
    expect(textOf(percentLine([-5, 250], 10, 80))).toBe('▁▇')
    expect(textOf(percentLine([50], 10, 80))).toBe('▄')
  })

  test('the alert tone starts at the threshold, and an unknown turn keeps its column as a dot', async () => {
    const cells = percentLine([79, 80, undefined, 100], 10, 80)
    expect(textOf(cells)[2]).toBe('·')
    expect([0, 1, 2, 3].map(index => toneAt(cells, index))).toEqual(['accent', 'alert', 'track', 'alert'])
    expect(percentLine([undefined, undefined], 10, 80)).toEqual([{ text: '··', tone: 'track' }])
    expect(textOf(percentLine([undefined, 10, 100], 2, 80))).toHaveLength(2)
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

describe('results', () => {
  const results: readonly TurnResult[] = [
    { outcome: 'answer', hasShipped: true },
    { outcome: 'answer', hasShipped: false },
    { outcome: 'aborted', hasShipped: true },
    { outcome: 'refusal', hasShipped: false },
    { outcome: 'error', hasShipped: false },
  ]

  test('each outcome has its kind, and each kind its own shape', async () => {
    expect(results.map(resultKind)).toEqual(['shipped', 'answer', 'stopped', 'failed', 'failed'])
    const marks = Object.values(RESULT_MARKS).map(mark => mark.text)
    expect(new Set(marks).size).toBe(marks.length)
  })

  test('one mark per turn, newest kept', async () => {
    expect(textOf(resultStrip(results, 10))).toBe('■□–××')
    expect(textOf(resultStrip(results, 2))).toBe('××')
    expect(resultStrip([], 10)).toEqual([])
  })
})
