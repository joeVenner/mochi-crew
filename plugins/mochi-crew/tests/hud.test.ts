import { describe, expect, test } from 'claude-code/testing'

import type { Worker } from '../types'
import { GUTTER, barCells, barWidthFor, column, comboBadge, crewSummary, gutter, hudRule, hudWidthFor, ruleFor, vitalNote } from '../hooks/hud'
import { missionCount } from '../hooks/missions'

const worker = (id: string, type: string): Worker => ({ id, type, description: 'x', joinedAt: 0 })

describe('hud', () => {
  test('the combo badge shows from a streak of 2', async () => {
    expect(comboBadge(0)).toBe('')
    expect(comboBadge(1)).toBe('')
    expect(comboBadge(5)).toBe('x5')
  })

  test('the crew folds into one line of role emojis', async () => {
    expect(crewSummary([])).toBeNull()
    expect(crewSummary([worker('a', 'Explore'), worker('b', 'Plan')])).toBe('EXP ARC')
    const five = ['a', 'b', 'c', 'd', 'e'].map(id => worker(id, 'general-purpose'))
    expect(crewSummary(five)).toBe('DEV DEV DEV +2')
  })
})

describe('instrument panel layout', () => {
  test('every row starts its value in the same column', async () => {
    for (const label of ['level', 'mood', 'energy', 'streak', 'next', 'log', 'AUD']) expect(gutter(label)).toHaveLength(GUTTER)
    expect(column('6', 3)).toBe('  6')
    expect(column('100', 3)).toBe('100')
  })

  test('bars fit the narrowest and widest panes', async () => {
    expect(barWidthFor(40)).toBe(17)
    expect(barWidthFor(50)).toBe(24)
    expect(barWidthFor(84)).toBe(53)
    expect(barWidthFor(300)).toBe(72)
    expect(barWidthFor(20)).toBe(8)
    // gutter + value + gap + bar + note stays inside 40 columns
    expect(2 + GUTTER + 5 + barWidthFor(40) + 5).toBeLessThanOrEqual(40)
  })

  test('bar cells split by fraction and clamp', async () => {
    expect(barCells(0.47, 10)).toEqual({ filled: 5, empty: 5 })
    expect(barCells(-1, 10)).toEqual({ filled: 0, empty: 10 })
    expect(barCells(3, 10)).toEqual({ filled: 10, empty: 0 })
  })

  test('rules, notes and counts', async () => {
    expect(ruleFor(40)).toHaveLength(38)
    expect(ruleFor(200)).toHaveLength(62)
    expect(vitalNote(16)).toBe('low')
    expect(vitalNote(25)).toBe('')
    expect(missionCount(['green'])).toBe('1/4')
  })
})

describe('the HUD under the scene', () => {
  test('keeps an even margin, gives it up in a narrow pane and stays centered in a wide one', async () => {
    expect([44, 59, 60, 88, 200].map(hudWidthFor)).toEqual([44, 59, 56, 84, 110])
    expect(hudRule(84)).toHaveLength(82)
  })
})
