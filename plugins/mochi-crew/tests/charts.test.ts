import { describe, expect, test } from 'claude-code/testing'

import { pips } from '../hooks/charts'
import type { HudCell } from '../hooks/charts'

const textOf = (cells: readonly HudCell[]): string => cells.map(cell => cell.text).join('')

describe('pips', () => {
  test('filled then empty, none, all, and nothing to earn', async () => {
    expect(textOf(pips(2, 5))).toBe('◆◆◇◇◇')
    expect(pips(0, 3)).toEqual([{ text: '◇◇◇', tone: 'dim' }])
    expect(pips(3, 3)).toEqual([{ text: '◆◆◆', tone: 'accent' }])
    expect(textOf(pips(99, 3))).toBe('◆◆◆')
    expect(pips(0, 0)).toEqual([])
  })
})
