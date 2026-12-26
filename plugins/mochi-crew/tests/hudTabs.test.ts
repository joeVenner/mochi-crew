import { describe, expect, test } from 'claude-code/testing'

import type { TurnSample, Worker } from '../types'
import { ACHIEVEMENTS } from '../hooks/achievements'
import { MAX_VISIBLE_WORKERS } from '../hooks/crew'
import { EMPTY_CACHE } from '../hooks/meter'
import type { MeterView } from '../hooks/meterRows'
import { MISSIONS } from '../hooks/missions'
import { DEFAULT_SCENE, DEFAULT_TAB, HUD_TABS, SCENE_SETTINGS, isHudTab, isSceneSetting, nextSceneSetting } from '../hooks/hudSettings'
import { BESIDE_GAP, fitRows, mochiRows, nowRows, overviewRows, planBeside, planPane, statsRows, wrappedRows } from '../hooks/hudTabs'
import type { HudRow, NowView, StatsView } from '../hooks/hudTabs'
import { SCENE_ROWS } from '../hooks/sprite'

const BUDGETS = Array.from({ length: 30 }, (_, i) => i + 1)
const textOf = (row: HudRow | undefined): string => row?.cells.map(cell => cell.text).join('') ?? ''
const keysOf = (rows: readonly HudRow[]): readonly string[] => rows.map(row => row.key)
const row = (key: string, rank: number): HudRow => ({ key, rank, cells: [] })
const worker = (id: string): Worker => ({ id, type: 'Explore', description: 'x', joinedAt: 0 })

const meter = (over: Partial<MeterView> = {}): MeterView => ({
  modelId: 'claude-opus-5-5',
  provider: 'api-key',
  measure: { tokens: 620_000, window: 1_000_000, percent: 62, limits: [], costUsd: 4.12 },
  cache: { turns: 4, read: 910, write: 60, uncached: 30, output: 5 },
  idleMs: 0,
  isCold: false,
  ...over,
})
const sample = (edits: number): TurnSample => ({ outcome: 'answer', durationMs: 1000, edits })
const stats = (over: Partial<StatsView> = {}): StatsView => ({
  meter: meter(), contextTrail: [10, 40, 90], history: [sample(2), sample(0)], totals: { turns: 2, edits: 2, shipped: 1, workingMs: 2000 }, ...over,
})
const now = (over: Partial<NowView> = {}): NowView => ({
  bug: { command: 'npm test', checks: ['npm test'], spawnedAt: 0 },
  crew: [worker('a'), worker('b')],
  meter: meter(),
  filesLine: 'a.ts',
  isFileLive: true,
  missionLine: 'go green',
  missionCount: '1/4',
  journalLine: '2 turns',
  ...over,
})
const mochi = { stats: { xp: 120, edits: 9, combo: 3 }, mood: 10, energy: 80, badges: 2, missionsDone: 1 }

describe('hud settings', () => {
  test('tabs and scene settings are recognized; anything else is not', async () => {
    expect(HUD_TABS).toEqual(['now', 'stats', 'files', 'mochi'])
    expect(HUD_TABS.every(isHudTab)).toBe(true)
    expect(SCENE_SETTINGS.every(isSceneSetting)).toBe(true)
    for (const value of [undefined, null, 1, '', 'Now', 'toString']) {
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

describe('nowRows', () => {
  test('shows everything when there is room', async () => {
    expect(keysOf(nowRows(now(), 60, 30))).toEqual(['bug', 'a', 'b', 'meter-context', 'files', 'next', 'log'])
  })

  test('the crew folds into one line when it does not fit', async () => {
    const rows = nowRows(now(), 60, 6)
    expect(keysOf(rows)).toEqual(['bug', 'crew', 'meter-context', 'files', 'next', 'log'])
    expect(textOf(rows[1])).toBe('crew    EXP EXP')
  })

  test('a crew past the visible limit says how many more', async () => {
    const crew = Array.from({ length: MAX_VISIBLE_WORKERS + 2 }, (_, i) => worker(`w${i}`))
    expect(textOf(nowRows(now({ crew }), 60, 30).find(r => r.key === 'crew-more'))).toContain('+2 more on the crew')
  })

  test('empty parts leave no rows, and no budget is exceeded', async () => {
    const bare = now({ bug: null, crew: [], filesLine: null, journalLine: null, meter: meter({ measure: null }) })
    expect(keysOf(nowRows(bare, 40, 30))).toEqual(['next'])
    for (const budget of BUDGETS) expect(nowRows(now(), 40, budget).length).toBeLessThanOrEqual(budget)
    expect(keysOf(nowRows(now(), 40, 1))).toEqual(['bug'])
  })
})

describe('statsRows', () => {
  const groupSize = (rows: readonly HudRow[], prefix: string): number => rows.filter(r => r.key.startsWith(prefix)).length

  test('says so before there is anything to chart', async () => {
    const empty = stats({ meter: meter({ measure: null, cache: EMPTY_CACHE }), contextTrail: [], history: [] })
    expect(keysOf(statsRows(empty, 60, 10))).toEqual(['stats-empty'])
  })

  test('one context point draws no trend; unreported cache draws no mix', async () => {
    const rows = statsRows(stats({ contextTrail: [50], meter: meter({ cache: { turns: 3, read: 0, write: 0, uncached: 90_000, output: 1 } }) }), 60, 30)
    expect(groupSize(rows, 'context-chart-')).toBe(0)
    expect(groupSize(rows, 'cache-')).toBe(0)
  })

  test('the chart and the bar with its legend stay whole or go, within every budget', async () => {
    for (const columns of [30, 60]) {
      for (const budget of BUDGETS) {
        const rows = statsRows(stats(), columns, budget)
        expect(rows.length).toBeLessThanOrEqual(budget)
        expect([0, 3]).toContain(groupSize(rows, 'context-chart-'))
        expect([0, 2]).toContain(groupSize(rows, 'cache-'))
      }
    }
    const all = statsRows(stats(), 60, 30)
    expect([groupSize(all, 'context-chart-'), groupSize(all, 'cache-')]).toEqual([3, 2])
  })

  test('history rows summarize the turns, and long, huge histories stay in the pane', async () => {
    const rows = statsRows(stats(), 60, 30)
    expect(textOf(rows.find(r => r.key === 'edits'))).toContain('2 total')
    expect(textOf(rows.find(r => r.key === 'results'))).toContain('1 shipped')
    const history = Array.from({ length: 60 }, () => ({ outcome: 'answer' as const, durationMs: 1e7, edits: 1e4 }))
    const contextTrail = Array.from({ length: 60 }, (_, i) => i * 3)
    for (const columns of [30, 60, 200]) {
      for (const r of statsRows(stats({ history, contextTrail }), columns, 30)) {
        if (['turns', 'edits', 'results', 'context-chart-1', 'cache-mix'].includes(r.key)) expect(textOf(r).length).toBeLessThanOrEqual(columns)
      }
    }
  })
})

describe('mochiRows', () => {
  test('level, vitals, streak and pips', async () => {
    const rows = mochiRows(mochi, 60, 30)
    expect(keysOf(rows)).toEqual(['level', 'mood', 'energy', 'streak', 'badges', 'goals'])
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

describe('overviewRows', () => {
  const view = { now: now(), stats: stats(), mochi, help: 'press a key' }

  test('a tall pane shows every part under a plain title, each key once', async () => {
    const rows = overviewRows(view, 60, 60)
    const titles = rows.filter(r => r.key.endsWith('-title')).map(r => r.cells[0]?.text)
    expect(titles).toEqual(['Usage', 'Turns', 'Mochi', 'Keys'])
    expect(new Set(keysOf(rows)).size).toBe(rows.length)
    expect(keysOf(rows).filter(key => key === 'meter-context')).toHaveLength(1)
  })

  test('a part goes whole or not at all, and no budget is exceeded', async () => {
    const whole = overviewRows(view, 60, 60)
    for (let budget = 1; budget <= 60; budget += 1) {
      const rows = overviewRows(view, 60, budget)
      expect(rows.length).toBeLessThanOrEqual(budget)
      const keys = keysOf(rows)
      if (keys.includes('mochi-title')) expect(keys).toContain('badges')
      if (keys.includes('turns-title')) expect(keys).toContain('results')
      expect(keys.filter(key => !keysOf(whole).includes(key) && key !== 'crew')).toEqual([])
    }
  })

  test('a taller pane only ever adds parts, and the trend evicts none', async () => {
    const titles = (contextTrail: readonly number[], budget: number) =>
      keysOf(overviewRows({ ...view, stats: stats({ contextTrail }) }, 60, budget)).filter(key => key.endsWith('-title'))
    for (let budget = 1; budget < 60; budget += 1) {
      expect(titles([10, 40], budget + 1).slice(0, titles([10, 40], budget).length)).toEqual(titles([10, 40], budget))
      expect(titles([10, 40], budget)).toEqual(titles([10], budget))
    }
  })

  test('parts with nothing to say, and the key help of a focused pane, are left out', async () => {
    const quiet = { ...view, stats: stats({ meter: meter({ measure: null, cache: { turns: 0, read: 0, write: 0, uncached: 0, output: 0 } }), contextTrail: [], history: [] }), help: null }
    expect(overviewRows(quiet, 60, 60).filter(r => r.key.endsWith('-title')).map(r => r.key)).toEqual(['mochi-title'])
  })
})
