import { describe, expect, test } from 'claude-code/testing'

import type { Measure } from '../types'
import { BAR_GLYPH, barWidthFor } from '../hooks/hud'
import { EMPTY_CACHE } from '../hooks/meter'
import { meterRows, modelNote } from '../hooks/meterRows'
import type { MeterRow, MeterView } from '../hooks/meterRows'

const textOf = (row: MeterRow | undefined): string => row?.cells.map(cell => cell.text).join('') ?? ''
const toneOf = (row: MeterRow | undefined, text: string): string | undefined => row?.cells.find(cell => cell.text.includes(text))?.tone
const rowNamed = (rows: readonly MeterRow[], key: string): MeterRow | undefined => rows.find(row => row.key === key)

const measure = (over: Partial<Measure> = {}): Measure => ({ tokens: 620_000, window: 1_000_000, percent: 62, limits: [], costUsd: 4.12, ...over })
const view = (over: Partial<MeterView> = {}): MeterView => ({
  modelId: 'claude-opus-5-5',
  provider: 'api-key',
  measure: measure(),
  cache: { turns: 4, read: 910, write: 60, uncached: 30, output: 5 },
  idleMs: 2 * 60_000,
  isCold: false,
  ...over,
})

const BAR = 10

describe('meter rows', () => {
  test('nothing before the first measurement', async () => {
    expect(meterRows(view({ measure: null }), BAR)).toEqual([])
  })

  test('only context and cache, whatever the provider or plan windows', async () => {
    const limits = [{ kind: 'five_hour', percentUsed: 34 }, { kind: 'spend_limit', percentUsed: 61 }]
    for (const provider of ['api-key', 'subscription', 'gateway', 'anthropic'] as const) {
      const rows = meterRows(view({ provider, measure: measure({ limits }) }), BAR)
      expect(rows.map(row => row.key)).toEqual(['meter-context', 'meter-cache'])
      expect(rows.some(row => textOf(row).includes('$'))).toBe(false)
    }
    const rows = meterRows(view(), BAR)
    expect(textOf(rows[0])).toBe(`context  62% ${BAR_GLYPH.repeat(BAR)}  620k/1M`)
    expect(textOf(rows[1])).toBe('cache    91% reused  idle 2m')
  })

  test('the model note names the model and who serves it', async () => {
    expect(modelNote(view({ measure: null }))).toBeNull()
    expect(modelNote(view())).toBe('opus 5.5 · api key')
    expect(modelNote(view({ provider: 'subscription' }))).toBe('opus 5.5 · plan')
    expect(modelNote(view({ provider: 'unknown' }))).toBe('opus 5.5')
    expect(modelNote(view({ modelId: null }))).toBe('api key')
  })

  test('context that needs you turns to the alert color', async () => {
    const full = meterRows(view({ measure: measure({ tokens: 870_000, percent: 87 }) }), BAR)
    expect(toneOf(rowNamed(full, 'meter-context'), ' 87')).toBe('alert')
    expect(toneOf(rowNamed(meterRows(view(), BAR), 'meter-context'), ' 62')).toBe('strong')
  })

  test('after a compact the context reads unknown until the next reply', async () => {
    const rows = meterRows(view({ measure: measure({ tokens: undefined, percent: undefined }) }), BAR)
    expect(textOf(rowNamed(rows, 'meter-context'))).toBe(`context   –  ${BAR_GLYPH.repeat(BAR)}  —/1M`)
  })

  test('no window size means no fraction', async () => {
    expect(textOf(rowNamed(meterRows(view({ measure: measure({ window: 0 }) }), BAR), 'meter-context'))).not.toContain('/')
  })

  test('cache: unreported is called out, idle shows from a minute, cold only when certain', async () => {
    const stripped = { turns: 3, read: 0, write: 0, uncached: 90_000, output: 30 }
    const off = rowNamed(meterRows(view({ cache: stripped }), BAR), 'meter-cache')
    expect(textOf(off)).toBe('cache   not reported')
    expect(toneOf(off, 'not reported')).toBe('alert')
    expect(textOf(rowNamed(meterRows(view({ idleMs: 59_000 }), BAR), 'meter-cache'))).toBe('cache    91% reused')
    expect(textOf(rowNamed(meterRows(view({ idleMs: 70 * 60_000, isCold: true }), BAR), 'meter-cache'))).toBe('cache    91% reused  idle 1h10m cold')
    expect(textOf(rowNamed(meterRows(view({ cache: EMPTY_CACHE, idleMs: null }), BAR), 'meter-cache'))).toBe('cache     –')
  })

  test('Foundry and Bedrock ids read short; deployment names stay', async () => {
    expect(modelNote(view({ provider: 'bedrock', modelId: 'us.anthropic.claude-sonnet-4-5-20250929-v1:0' }))).toBe('sonnet 4.5 · bedrock')
    expect(modelNote(view({ provider: 'foundry', modelId: 'team-opus-prod' }))).toBe('team-opus-prod · foundry')
  })

  test('at the narrowest pane the bars still leave the core of every row visible', async () => {
    // The HUD lays out in bodyColumns less its padding; rows are truncated, never wrapped.
    for (const columns of [30, 40, 60, 90]) {
      const width = barWidthFor(columns)
      const rows = meterRows(view({ provider: 'subscription', measure: measure({ limits: [{ kind: 'five_hour', percentUsed: 34 }] }) }), width)
      for (const row of rows) {
        const core = row.cells.filter(cell => cell.tone !== 'dim').map(cell => cell.text).join('')
        expect(core.length <= Math.max(columns - 2, 8 + 5 + width)).toBe(true)
      }
    }
  })
})
