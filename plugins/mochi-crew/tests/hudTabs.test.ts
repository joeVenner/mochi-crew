import { describe, expect, test } from 'claude-code/testing'

import { ACHIEVEMENTS } from '../hooks/achievements'
import { MISSIONS } from '../hooks/missions'
import { DEFAULT_SCENE, DEFAULT_TAB, HUD_TABS, SCENE_SETTINGS, isHudTab, isSceneSetting, nextSceneSetting } from '../hooks/hudSettings'
import { BESIDE_GAP, fitRows, mochiRows, planBeside, planPane, wrappedRows } from '../hooks/hudTabs'
import type { HudRow } from '../hooks/hudTabs'
import { SCENE_ROWS } from '../hooks/sprite'

const BUDGETS = Array.from({ length: 30 }, (_, i) => i + 1)
const textOf = (row: HudRow | undefined): string => row?.cells.map(cell => cell.text).join('') ?? ''
const keysOf = (rows: readonly HudRow[]): readonly string[] => rows.map(row => row.key)
const row = (key: string, rank: number): HudRow => ({ key, rank, cells: [] })
const mochi = { stats: { xp: 120, edits: 9, combo: 3 }, mood: 10, energy: 80, badges: 2, missionsDone: 1, nextMission: 'Get the tests green' }

describe('hud settings', () => {
  test('tabs and scene settings are recognized; anything else is not', async () => {
    expect(HUD_TABS).toEqual(['now', 'files', 'mochi', 'net', 'scratch', 'news', 'tools'])
    expect(HUD_TABS.every(isHudTab)).toBe(true)
    expect(SCENE_SETTINGS.every(isSceneSetting)).toBe(true)
    for (const value of [undefined, null, 1, '', 'Now', 'stats', 'toString']) {
      expect(isHudTab(value)).toBe(false)
      expect(isSceneSetting(value)).toBe(false)
    }
    expect([DEFAULT_TAB, DEFAULT_SCENE]).toEqual(['now', 'auto'])
  })

  test('v steps auto, small, off and around', async () => {
    expect(SCENE_SETTINGS.map(nextSceneSetting)).toEqual(['small', 'off', 'auto'])
  })
})

describe('fitRows', () => {
  const rows = [row('a', 1), row('b', 9), row('c', 5), row('d', 5)]

  test('drops the lowest rank first, the later of equals, and keeps order', async () => {
    expect(fitRows(rows, 4)).toBe(rows)
    expect(keysOf(fitRows(rows, 3))).toEqual(['b', 'c', 'd'])
    expect(keysOf(fitRows(rows, 2))).toEqual(['b', 'c'])
    expect(fitRows(rows, 0)).toEqual([])
    expect(fitRows(rows, -2)).toEqual([])
    expect(fitRows([], 3)).toEqual([])
  })
})

describe('wrappedRows', () => {
  test('counts wrapped lines; an oversize label still takes one', async () => {
    expect(wrappedRows([], 10, 2)).toBe(0)
    expect(wrappedRows(['abcd', 'efgh'], 10, 2)).toBe(1)
    expect(wrappedRows(['abcd', 'efgh'], 9, 2)).toBe(2)
    expect(wrappedRows(['abcdefghijkl'], 5, 2)).toBe(1)
  })
})

describe('planPane', () => {
  test('never hands out more rows than the pane has beyond its chrome', async () => {
    for (let paneRows = 6; paneRows <= 80; paneRows += 1) {
      for (const setting of SCENE_SETTINGS) {
        for (const canDraw of [true, false]) {
          const { scene, bodyBudget } = planPane(paneRows, 5, setting, canDraw)
          expect(bodyBudget + (scene === null ? 0 : SCENE_ROWS[scene])).toBeLessThanOrEqual(paneRows - 5)
          expect(bodyBudget).toBeGreaterThanOrEqual(1)
        }
      }
    }
  })

  test('the body keeps one row when chrome takes the whole pane', async () => {
    expect(planPane(3, 5, 'auto', true)).toEqual({ scene: null, bodyBudget: 1 })
  })

  test('full only with comfortable room, then mini, then none', async () => {
    expect(planPane(SCENE_ROWS.full + 8, 0, 'auto', true)).toEqual({ scene: 'full', bodyBudget: 8 })
    expect(planPane(SCENE_ROWS.full + 7, 0, 'auto', true).scene).toBe('mini')
    expect(planPane(SCENE_ROWS.mini + 3, 0, 'auto', true)).toEqual({ scene: 'mini', bodyBudget: 3 })
    expect(planPane(SCENE_ROWS.mini + 2, 0, 'auto', true).scene).toBeNull()
    expect(planPane(80, 0, 'small', true).scene).toBe('mini')
    expect(planPane(80, 0, 'off', true).scene).toBeNull()
    expect(planPane(80, 0, 'auto', false).scene).toBeNull()
  })
})

describe('planBeside', () => {
  test('scene and figures share the width exactly, and the pane stays short', async () => {
    for (let columns = 88; columns <= 260; columns += 1) {
      const plan = planBeside(columns, 40, 4, 'auto')
      expect((plan?.sceneColumns ?? 0) + BESIDE_GAP + (plan?.hudColumns ?? 0)).toBe(columns)
      expect(plan?.scene).toBe('mini')
      expect(plan?.bodyBudget).toBe(12)
    }
    expect(planBeside(208, 13, 4, 'small')?.bodyBudget).toBe(9)
  })

  test('steps back when the pane is narrow or short, or the scene is hidden', async () => {
    expect(planBeside(87, 40, 4, 'auto')).toBeNull()
    expect(planBeside(200, SCENE_ROWS.mini - 1, 4, 'auto')).toBeNull()
    expect(planBeside(200, 40, 4, 'off')).toBeNull()
  })
})

describe('mochiRows', () => {
  test('level, vitals, streak and pips', async () => {
    const rows = mochiRows(mochi, 60, 30)
    expect(keysOf(rows)).toEqual(['level', 'mood', 'energy', 'streak', 'badges', 'goals', 'next'])
    expect(textOf(rows[6])).toContain('next: Get the tests green')
    expect(textOf(rows[1])).toContain('low')
    expect(textOf(rows[2])).not.toContain('low')
    expect(textOf(rows[3])).toContain('x3')
    expect(textOf(rows[4])).toContain(`2/${ACHIEVEMENTS.length}`)
    expect(textOf(rows[5])).toContain(`1/${MISSIONS.length} this session`)
  })

  test('stays within every budget, level kept last', async () => {
    for (const budget of BUDGETS) expect(mochiRows(mochi, 40, budget).length).toBeLessThanOrEqual(budget)
    expect(keysOf(mochiRows(mochi, 40, 1))).toEqual(['level'])
  })
})
