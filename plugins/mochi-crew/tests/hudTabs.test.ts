import { describe, expect, test } from 'claude-code/testing'

import type { LimitWindow, TurnSample, Worker } from '../types'
import { ACHIEVEMENTS } from '../hooks/achievements'
import { MAX_VISIBLE_WORKERS } from '../hooks/crew'
import { EMPTY_CACHE } from '../hooks/meter'
import type { MeterView } from '../hooks/meterRows'
import { MISSIONS } from '../hooks/missions'
import { DEFAULT_SCENE, DEFAULT_TAB, HUD_TABS, SCENE_SETTINGS, isHudTab, isSceneSetting, nextSceneSetting } from '../hooks/hudSettings'
import { BESIDE_GAP, fitRows, mochiRows, changedFiles, nowRows, overviewRows, planBeside, planPane, statsRows, wrappedRows } from '../hooks/hudTabs'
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
const sample = (edits: number, over: Partial<TurnSample> = {}): TurnSample => ({ turnId: 't', outcome: 'answer', durationMs: 1000, edits, ...over })
const NO_TOTALS = { turns: 0, workingMs: 0, commands: 0, failedCommands: 0, greenRuns: 0 }
const stats = (over: Partial<StatsView> = {}): StatsView => ({
  meter: meter(), history: [sample(2), sample(0)], totals: { turns: 2, workingMs: 2000, commands: 3, failedCommands: 1, greenRuns: 1 }, now: 1000, ...over,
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
    expect(HUD_TABS).toEqual(['now', 'stats', 'files', 'mochi', 'net', 'scratch', 'news'])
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
  const HOUR = 3_600_000
  const OUTCOMES = ['answer', 'answer', 'aborted', 'error'] as const
  /** A long, varied history: every outcome, unknown context here and there, long durations. */
  const turnsOf = (count: number): readonly TurnSample[] => Array.from({ length: count }, (_, i) => sample(i % 3, {
    turnId: `t${i}`,
    outcome: OUTCOMES[i % 4] ?? 'answer',
    durationMs: 1000 + i * 9000,
    costUsd: i * 1234,
    ...(i % 7 === 3 ? {} : { contextPercent: (i * 5) % 101 }),
  }))
  const limits = [{ kind: 'five_hour', percentUsed: 20, resetsAt: 1000 + 3 * HOUR }, { kind: 'seven_day', percentUsed: 80 }]
  const planned = (windows: readonly LimitWindow[] = limits, over: Partial<MeterView> = {}): MeterView =>
    meter({ provider: 'subscription', measure: { tokens: 620_000, window: 1_000_000, percent: 62, limits: windows, costUsd: 4.12 }, ...over })
  const unreported = { turns: 3, read: 0, write: 0, uncached: 90_000, output: 1 }
  const rowOf = (rows: readonly HudRow[], key: string): HudRow | undefined => rows.find(r => r.key === key)
  /** A turn row's bars: what sits between its label and its note. */
  const barsOf = (r: HudRow | undefined): string => r?.cells.slice(1).filter(cell => !cell.text.startsWith('  ')).map(cell => cell.text).join('') ?? ''
  const CHARTS = ['turn-context', 'turn-time', 'turn-edits', 'turn-result']

  test('says so before there is anything to chart', async () => {
    const empty = stats({ meter: meter({ measure: null, cache: EMPTY_CACHE }), history: [], totals: NO_TOTALS })
    expect(keysOf(statsRows(empty, 60, 10))).toEqual(['stats-empty'])
  })

  test('a tall pane shows three groups with air between them', async () => {
    const rows = statsRows(stats(), 60, 30)
    expect(keysOf(rows)).toEqual([
      'head-limits', 'meter-context', 'meter-cost', 'meter-cache', 'gap-1',
      'head-turns', 'turn-time', 'turn-edits', 'turn-result', 'turn-legend', 'gap-2', 'session',
    ])
    expect(textOf(rowOf(rows, 'head-limits'))).toBe('LIMITS  opus 5.5 · api key')
    expect(textOf(rowOf(rows, 'session'))).toBe('SESSION  2 turns in 2s · 3 commands, 1 failed')
    expect(textOf(rowOf(statsRows(stats(), 80, 30), 'session'))).toBe('SESSION  2 turns in 2s · 3 commands, 1 failed · 1 test pass')
  })

  test('no budget is exceeded, keys stay unique, and headings are all there or all gone', async () => {
    for (const view of [stats(), stats({ meter: planned(), history: turnsOf(60) })]) {
      for (const columns of [30, 60, 110]) {
        for (const budget of BUDGETS) {
          const keys = keysOf(statsRows(view, columns, budget))
          expect(keys.length).toBeLessThanOrEqual(budget)
          // The totals and the legend go before the headings do.
          if (!keys.some(key => key.startsWith('head-'))) expect(keys.filter(key => key === 'session' || key === 'turn-legend')).toEqual([])
          expect(new Set(keys).size).toBe(keys.length)
          expect([0, 2]).toContain(keys.filter(key => key.startsWith('head-')).length)
          // Without its heading the context chart would read as a second gauge.
          if (!keys.includes('head-turns')) expect(keys).not.toContain('turn-context')
        }
      }
    }
  })

  test('every chart row has one column per shown turn', async () => {
    for (const [columns, width] of [[30, 8], [60, 25], [110, 75]] as const) {
      for (const count of [5, 12, 60]) {
        const rows = statsRows(stats({ history: turnsOf(count) }), columns, 30)
        for (const key of CHARTS) expect(barsOf(rowOf(rows, key))).toHaveLength(Math.min(count, width))
      }
    }
  })

  test('the notes and heading describe the turns shown, not the older ones', async () => {
    const old = Array.from({ length: 35 }, () => sample(100, { outcome: 'error', durationMs: 9e6, contextPercent: 99 }))
    const recent = Array.from({ length: 25 }, () => sample(1, { contextPercent: 40 }))
    const rows = statsRows(stats({ history: [...old, ...recent] }), 60, 30)
    expect(textOf(rowOf(rows, 'head-turns'))).toBe('LAST 25 TURNS  old → new')
    expect(textOf(rowOf(rows, 'turn-context'))).toContain('peak 40%')
    expect(textOf(rowOf(rows, 'turn-time'))).toContain('avg 1s · max 1s')
    expect(textOf(rowOf(rows, 'turn-edits'))).toContain('25 total')
    expect(textOf(rowOf(rows, 'turn-result'))).toContain('  25 shipped')
    expect(textOf(rowOf(rows, 'turn-result'))).not.toContain('failed')
    expect(textOf(rowOf(rows, 'turn-legend'))).not.toContain('failed')
  })

  test('fewer than five turns draw no bars, only the result strip', async () => {
    for (let count = 1; count < 5; count += 1) {
      const rows = statsRows(stats({ history: Array.from({ length: count }, () => sample(1, { contextPercent: 30 })) }), 60, 30)
      expect(textOf(rowOf(rows, 'turn-context'))).toBe('context peak 30%')
      expect(textOf(rowOf(rows, 'turn-time'))).toBe('time    avg 1s · max 1s')
      expect(textOf(rowOf(rows, 'turn-edits'))).toBe(`edits   ${count} total`)
      expect(barsOf(rowOf(rows, 'turn-result'))).toBe('■'.repeat(count))
      expect(textOf(rowOf(rows, 'head-turns'))).toBe(count === 1 ? 'LAST TURN' : `LAST ${count} TURNS`)
    }
  })

  test('no context figure at all leaves the context chart out', async () => {
    expect(keysOf(statsRows(stats(), 60, 30))).not.toContain('turn-context')
  })

  test('a note that does not fit is dropped whole, and every row stays in the pane', async () => {
    const history = Array.from({ length: 60 }, (_, i) => sample(1000, { durationMs: 1e7, contextPercent: i, outcome: i % 2 === 0 ? 'error' : 'aborted' }))
    const view = stats({ meter: planned(), history, totals: { turns: 999, workingMs: 1e9, commands: 999, failedCommands: 99, greenRuns: 99 } })
    for (let columns = 30; columns <= 110; columns += 1) {
      const rows = statsRows(view, columns, 30)
      for (const r of rows) expect(textOf(r).length).toBeLessThanOrEqual(columns)
      const noteOf = (key: string): string => rowOf(rows, key)?.cells.at(-1)?.text ?? ''
      const time = noteOf('turn-time')
      if (time.startsWith('  ')) expect(['  avg 2h 46m · max 2h 46m', '  avg 2h 46m', '  max 2h 46m']).toContain(time)
      const edits = noteOf('turn-edits')
      if (edits.startsWith('  ')) expect(edits).toMatch(/^  \d+000 total$/)
    }
    expect(textOf(rowOf(statsRows(view, 30, 30), 'turn-time'))).not.toContain('·')
  })

  test('each plan window gets a gauge as long as the context one, red from 90%', async () => {
    const windows = [{ kind: 'five_hour', percentUsed: 89 }, { kind: 'seven_day', percentUsed: 90 }, { kind: 'spend_limit', percentUsed: 120 }]
    const rows = statsRows(stats({ meter: planned(windows) }), 60, 30)
    const keys = ['limit-five_hour', 'limit-seven_day', 'limit-spend_limit']
    expect(keysOf(rows).filter(key => key.startsWith('limit-'))).toEqual(keys)
    const barOf = (key: string): number => textOf(rowOf(rows, key)).replace(/[^━]/g, '').length
    for (const key of keys) expect(barOf(key)).toBe(barOf('meter-context'))
    expect(keys.map(key => rowOf(rows, key)?.cells[1]?.tone)).toEqual(['strong', 'alert', 'alert'])
    expect(textOf(rowOf(rows, 'limit-seven_day'))).toContain('7d       90% ')
  })

  test('no dollars on a plan or an undetermined sign-in; a gateway keeps the estimate beside its limit', async () => {
    for (const provider of ['subscription', 'anthropic', 'unknown'] as const) {
      const rows = statsRows(stats({ meter: planned(limits, { provider }), history: turnsOf(6) }), 110, 30)
      expect(keysOf(rows)).not.toContain('meter-cost')
      expect(rows.map(textOf).join('')).not.toContain('$')
    }
    const gateway = statsRows(stats({ meter: planned([{ kind: 'spend_limit', percentUsed: 63 }], { provider: 'gateway' }) }), 60, 30)
    expect(textOf(rowOf(gateway, 'meter-cost'))).toBe('cost    $4.12 est')
  })

  test('the reset time shows only while it is ahead', async () => {
    const note = (resetsAt?: number): string => {
      const windows = [{ kind: 'five_hour', percentUsed: 10, ...(resetsAt === undefined ? {} : { resetsAt }) }]
      return textOf(rowOf(statsRows(stats({ meter: planned(windows) }), 60, 30), 'limit-five_hour'))
    }
    expect(note(1000 + 3 * HOUR)).toContain('  resets in 3h')
    expect(note(1000 + 75 * HOUR)).toContain('  resets in 3d3h')
    for (const resetsAt of [undefined, 1000, 5]) expect(note(resetsAt)).not.toContain('resets')
  })

  test('the shortest pane keeps context, then the fullest window', async () => {
    const view = stats({ meter: planned(), history: turnsOf(8) })
    expect(keysOf(statsRows(view, 60, 1))).toEqual(['meter-context'])
    expect(keysOf(statsRows(view, 60, 2))).toEqual(['meter-context', 'limit-seven_day'])
  })

  test('an unreported cache keeps its alert row', async () => {
    const bare = stats({ meter: meter({ cache: unreported }) })
    expect(keysOf(statsRows(bare, 60, 2))).toEqual(['meter-context', 'meter-cache'])
    expect(rowOf(statsRows(bare, 60, 2), 'meter-cache')?.cells.at(-1)?.tone).toBe('alert')
    expect(keysOf(statsRows(stats(), 60, 2))).toEqual(['meter-context', 'meter-cost'])
  })

  test('context growth and cost per turn follow three steps of history', async () => {
    const history = [10, 16, 22, 28].map((contextPercent, i) => sample(0, { contextPercent, costUsd: 1 + i / 2 }))
    const rows = statsRows(stats({ history }), 80, 30)
    expect(textOf(rowOf(rows, 'meter-context'))).toContain('620k/1M · +6% a turn')
    expect(textOf(rowOf(rows, 'meter-cost'))).toBe('cost    $4.12 est · $0.50 a turn')
    const short = statsRows(stats({ history: history.slice(1) }), 80, 30)
    expect(short.map(textOf).join('')).not.toContain('a turn')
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
  const files = Array.from({ length: 7 }, (_, i) => ({ name: `f${i}.ts`, folder: 'src', isLive: i === 0 }))
  const view = { now: now(), files, mochi, help: 'press a key' }
  const drawn = (over = {}, budget = 60) => overviewRows({ ...view, ...over }, 60, budget)

  test('a tall pane shows short groups with air between them, and no charts', async () => {
    const rows = drawn()
    expect(new Set(keysOf(rows)).size).toBe(rows.length)
    expect(keysOf(rows).filter(key => key.startsWith('gap-'))).toHaveLength(4)
    expect(rows.map(r => textOf(r)).join('')).not.toMatch(/[▁-█▒░]/)
    expect(textOf(rows.find(r => r.key === 'file-0'))).toBe('changed f0.ts  src')
    expect(textOf(rows.find(r => r.key === 'file-more'))).toContain('and 2 more')
    expect(rows.length).toBeLessThanOrEqual(22)
  })

  test('every plan window has a bar as long as the context one, red when nearly used', async () => {
    const limits = [{ kind: 'five_hour', percentUsed: 3 }, { kind: 'seven_day', percentUsed: 95 }]
    const base = meter()
    const rows = drawn({ now: { ...now(), meter: { ...base, measure: { ...base.measure, limits } } } })
    const barOf = (key: string) => textOf(rows.find(r => r.key === key)).replace(/[^━]/g, '').length
    const keys = keysOf(rows).filter(key => key.startsWith('limit-'))
    expect(keys).toHaveLength(2)
    for (const key of keys) expect(barOf(key)).toBe(barOf('meter-context'))
    expect(rows.find(r => r.key === keys[1])?.cells[1]?.tone).toBe('alert')
  })

  test('groups go whole, a taller pane only adds, and no budget is exceeded', async () => {
    let last = 0
    for (let budget = 1; budget <= 60; budget += 1) {
      const rows = drawn({}, budget)
      expect(rows.length).toBeLessThanOrEqual(budget)
      const listed = keysOf(rows).filter(key => key.startsWith('file-')).length
      expect([0, 6]).toContain(listed)
      const gaps = keysOf(rows).filter(key => key.startsWith('gap-')).length
      expect(gaps).toBeGreaterThanOrEqual(last)
      last = gaps
    }
  })

  test('the file in hand keeps its line until the list marks it, or when the list does not fit', async () => {
    const reading = { ...now(), filesLine: 'reading b.ts', isFileLive: true }
    const idle = files.map(file => ({ ...file, isLive: false }))
    expect(keysOf(drawn({ now: reading, files: idle }))).toContain('files')
    expect(keysOf(drawn({ now: reading }))).not.toContain('files')
    for (let budget = 6; budget <= 60; budget += 1) {
      const keys = keysOf(drawn({ now: { ...reading, crew: [] } }, budget))
      expect(keys.includes('files') || keys.includes('file-0')).toBe(true)
    }
  })

  test('a cost shows beside a spend limit, and a crew folds before the limits go', async () => {
    const base = meter()
    const limits = [{ kind: 'spend_limit', percentUsed: 95 }]
    const metered = { ...base, provider: 'gateway' as const, measure: { ...base.measure, limits, costUsd: 12.5 } }
    const quiet = { ...now(), crew: [], bug: null, meter: metered }
    expect(textOf(drawn({ now: quiet }).find(r => r.key === 'meter-cost'))).toContain('$12.50 est')
    const crew = [worker('x'), worker('y'), worker('z')]
    const least = drawn({ now: quiet, files: [] }, 60).findIndex(r => r.key === 'gap-2')
    const keys = keysOf(drawn({ now: { ...quiet, crew }, files: [] }, least + 1))
    expect(keys).toContain('crew')
    expect(keys).toContain('limit-spend_limit')
  })

  test('a happy Mochi takes one line; one that needs care says how', async () => {
    expect(keysOf(drawn({ mochi: { ...mochi, mood: 90, energy: 90 } }))).not.toContain('care')
    expect(textOf(drawn({ mochi: { ...mochi, mood: 0, energy: 0 } }).find(r => r.key === 'care'))).toContain('mood and energy')
  })

  test('changed files are newest first, once each, and only an edit in hand is live', async () => {
    const touched = [{ path: 'a.ts' }, { path: 'src/b.ts' }, { path: 'a.ts', workerId: 'w' }]
    expect(changedFiles(touched, { path: 'a.ts', kind: 'edit', since: 0 })).toEqual([
      { name: 'a.ts', folder: '', isLive: true }, { name: 'b.ts', folder: 'src', isLive: false },
    ])
    expect(changedFiles([{ path: 'src/a.ts' }, { path: 'src/a.ts', worktree: '/repo/wt/agent-1' }], null).map(file => file.folder)).toEqual(['src · in agent-1', 'src'])
    expect(changedFiles(touched, { path: 'a.ts', kind: 'read', since: 0 }).some(file => file.isLive)).toBe(false)
  })
})
