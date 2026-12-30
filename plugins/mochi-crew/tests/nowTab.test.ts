import { describe, expect, test } from 'claude-code/testing'

import type { TurnSample, Worker } from '../types'
import { MAX_VISIBLE_WORKERS } from '../hooks/crew'
import type { HudRow } from '../hooks/hudTabs'
import type { MeterView } from '../hooks/meterRows'
import { nowRows } from '../hooks/nowTab'
import type { NowView } from '../hooks/nowTab'

const HOUR = 3_600_000
const worker = (id: string): Worker => ({ id, type: 'Explore', description: 'x', joinedAt: 0 })
const sample = (contextPercent: number, durationMs = 1000, costUsd = 0): TurnSample => ({ turnId: `t${contextPercent}`, durationMs, contextPercent, costUsd })
const LIMITS = [{ kind: 'five_hour', percentUsed: 5, resetsAt: 1000 + 3 * HOUR }, { kind: 'seven_day', percentUsed: 11 }]
const meter = (percent = 12, limits = LIMITS, over: Partial<MeterView> = {}): MeterView => ({
  modelId: 'claude-opus-5-6', provider: 'subscription', cache: { turns: 4, read: 910, write: 60, uncached: 30, output: 5 }, idleMs: 0, isCold: false,
  measure: { tokens: percent * 10_000, window: 1_000_000, percent, limits, costUsd: 4.12 }, ...over,
})
const view = (over: Partial<NowView> = {}): NowView => ({
  bug: null, crew: [], meter: meter(), isWorking: false,
  work: { commands: 6, failedCommands: 1, files: ['src/net.ts', 'README.md'] },
  fileLine: null, history: [6, 8, 10, 12].map((percent, i) => sample(percent, i === 1 ? 1_124_000 : 1000, i / 2)),
  totals: { turns: 8, workingMs: 37 * 60_000, commands: 188, failedCommands: 4 },
  slowestPrompt: 'bump the version', help: null, now: 1000, ...over,
})
const textOf = (row: HudRow | undefined): string => row?.cells.map(cell => cell.text).join('') ?? ''
const draw = (over: Partial<NowView> = {}, columns = 100, budget = 40, isInline = false): readonly HudRow[] => nowRows(view(over), columns, budget, isInline)
const rowOf = (key: string, over: Partial<NowView> = {}, columns = 100): string => textOf(draw(over, columns).find(row => row.key === key))
const keysOf = (rows: readonly HudRow[]): readonly string[] => rows.map(row => row.key)

describe('the Now tab', () => {
  test('says what happened, what is left and how the chat went, in words', async () => {
    expect(keysOf(draw())).toEqual(['work', 'changed', 'gap-1', 'memory', 'limit-five_hour', 'limit-seven_day', 'gap-2', 'session', 'slowest', 'model', 'gap-3', 'advice'])
    expect(rowOf('work')).toBe('Last message  6 commands, 1 failed · 2 files changed')
    expect(rowOf('changed')).toBe('Changed       net.ts, README.md')
    expect(rowOf('memory')).toMatch(/^Chat memory    12% ━+  about 36 more messages · 120k\/1M$/)
    expect(rowOf('limit-five_hour')).toMatch(/^5-hour limit    5% ━+  resets in 3h$/)
    expect(rowOf('limit-seven_day')).toMatch(/^Weekly limit   11% ━+$/)
    expect(rowOf('session')).toBe('This chat     8 messages · 37m of work · 188 commands, 4 failed')
    expect(rowOf('slowest')).toBe('Slowest       18m 44s  “bump the version”')
    expect(rowOf('advice')).toBe('All good: nothing is close to running out')
  })

  test('before any message, while working, and after a plain answer', async () => {
    expect(rowOf('work', { work: null })).toBe('Last message  none yet')
    const none = { commands: 0, failedCommands: 0, files: [] }
    expect(rowOf('work', { work: none })).toContain('no Bash commands or edits')
    expect(rowOf('work', { work: none, isWorking: true })).toBe('So far        no Bash commands or edits yet')
    expect(rowOf('file', { fileLine: 'editing a.ts' })).toBe('Right now     editing a.ts')
  })

  test('the last line says what to do, the most pressing first', async () => {
    const full = [{ kind: 'seven_day', percentUsed: 93, resetsAt: 1000 + 5 * HOUR }]
    expect(rowOf('advice', { meter: meter(88, full) })).toContain('/compact')
    expect(rowOf('advice', { meter: meter(12, full) })).toBe('Weekly limit nearly used up: resets in 5h')
    expect(rowOf('advice', { meter: meter(12, [{ kind: 'spend_limit', percentUsed: 100, resetsAt: 5 }]) })).toBe('Spend limit reached')
    expect(rowOf('advice', { meter: meter(12, LIMITS, { cache: { turns: 3, read: 0, write: 0, uncached: 90_000, output: 1 } }) })).toContain('No prompt cache')
    expect(rowOf('advice', { meter: meter(12, LIMITS, { isCold: true }) })).toContain('rereads the whole chat')
    // Neither fine nor pressing, or nothing known: no claim.
    for (const quiet of [meter(75), meter(12, LIMITS, { measure: null })]) expect(rowOf('advice', { meter: quiet })).toBe('')
    const bug = { command: 'npm test', checks: ['npm test'], spawnedAt: 0 }
    expect([rowOf('bug', { bug }), rowOf('advice', { bug })]).toEqual(['Still failing npm test', ''])
  })

  test('how many messages are left only when the chat grows steadily', async () => {
    for (const history of [[], [sample(12), sample(12), sample(12), sample(12)], [sample(10), sample(12)]]) expect(rowOf('memory', { history })).not.toContain('more message')
    expect(rowOf('memory', { meter: meter(82) })).toContain('about 1 more message ·')
    expect(rowOf('memory', { meter: meter(84) })).toContain('nearly full after one more')
    expect(rowOf('memory', { meter: meter(97) })).not.toContain('more')
    // A chat that grows this fast is not all good, however empty it looks.
    const history = [0, 20, 40, 60].map(percent => sample(percent))
    expect(rowOf('advice', { history, meter: meter(60) })).toBe('')
  })

  test('money shows only where it is billed by use; a compact leaves memory unknown', async () => {
    expect(rowOf('cost')).toBe('')
    expect(rowOf('cost', { meter: meter(12, [], { provider: 'api-key' }) })).toBe('Cost          $4.12 est · $0.50 a message')
    const measure = { window: 1_000_000, limits: [] }
    expect(rowOf('memory', { meter: meter(12, [], { measure }) })).toMatch(/^Chat memory {5}–  ━+$/)
  })

  test('a narrow pane keeps the figures and gives up the bars', async () => {
    expect(rowOf('limit-five_hour', {}, 40)).toBe('5-hour limit    5%   resets in 3h')
    expect(rowOf('session', {}, 30)).toBe('This chat     8 messages')
  })

  test('a crew is listed, then folds into one line where it does not fit', async () => {
    const crew = Array.from({ length: MAX_VISIBLE_WORKERS + 2 }, (_, i) => worker(`w${i}`))
    expect(textOf(draw({ crew }).find(row => row.key === 'crew-more'))).toContain('+2 more on the crew')
    expect(keysOf(draw({ crew }, 100, 8))).toContain('crew')
  })

  test('every row fits the pane and every budget holds, the most important kept', async () => {
    const files = Array.from({ length: 40 }, (_, i) => `src/a-rather-long-name-${i}.ts`)
    const work = { commands: 999, failedCommands: 99, files }
    for (let columns = 40; columns <= 110; columns += 1) for (const row of draw({ work, meter: meter(12, [{ kind: 'seven_day_some_model', percentUsed: 120 }]) }, columns)) {
      if (row.key !== 'work' && row.key !== 'advice') expect([columns, row.key, textOf(row).length <= columns]).toEqual([columns, row.key, true])
    }
    for (let budget = 1; budget <= 20; budget += 1) {
      const rows = draw({}, 60, budget)
      expect(rows.length).toBeLessThanOrEqual(budget)
      expect(new Set(keysOf(rows)).size).toBe(rows.length)
    }
    expect(keysOf(draw({}, 60, 1))).toEqual(['memory'])
    expect(draw({}, 100, 40, true).length).toBeLessThanOrEqual(7)
    expect(keysOf(draw({}, 100, 40, true)).some(key => key.startsWith('gap-'))).toBe(false)
  })
})
