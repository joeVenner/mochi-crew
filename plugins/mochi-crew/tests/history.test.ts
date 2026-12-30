import { describe, expect, test } from 'claude-code/testing'

import type { Measure, TurnFigures, TurnSample } from '../types'
import { MAX_SAMPLES, addSample, contextPerTurn, costPerTurn, figuresOf, sampleOf, settleFigures } from '../hooks/history'

describe('turn history', () => {
  test('appends without touching the old list, and caps at the newest', async () => {
    const empty: readonly TurnSample[] = []
    let history = empty
    for (let i = 0; i < MAX_SAMPLES + 5; i += 1) history = addSample(history, sampleOf(`t${i}`, i, {}))
    expect(empty).toEqual([])
    expect(history).toHaveLength(MAX_SAMPLES)
    expect(history[0]?.durationMs).toBe(5)
    expect(history.at(-1)?.durationMs).toBe(MAX_SAMPLES + 4)
  })

  test('a sample rounds its duration and never goes below zero', async () => {
    expect(sampleOf('a', 12.6, {})).toEqual({ turnId: 'a', durationMs: 13 })
    expect(sampleOf('a', -50, {}).durationMs).toBe(0)
    expect(sampleOf('a', 1, { contextPercent: 40, costUsd: 0 })).toEqual({ turnId: 'a', durationMs: 1, contextPercent: 40, costUsd: 0 })
  })
})

const measure = (over: Partial<Measure> = {}): Measure => ({ tokens: 1, window: 100, percent: 1, limits: [], costUsd: undefined, ...over })
const turns = (...figures: readonly TurnFigures[]): readonly TurnSample[] => figures.map((figure, i) => sampleOf(`t${i}`, 1, figure))
const context = (...values: readonly (number | undefined)[]): readonly TurnSample[] =>
  turns(...values.map(value => (value === undefined ? {} : { contextPercent: value })))

describe('figures', () => {
  test('only what the measurement says, zero included', async () => {
    expect(figuresOf(null)).toEqual({})
    expect(figuresOf(measure({ percent: undefined }))).toEqual({})
    expect(figuresOf(measure({ percent: 0, costUsd: 0 }))).toEqual({ contextPercent: 0, contextWindow: 100, costUsd: 0 })
  })

  test('a late measurement updates the turn it belongs to and nothing else', async () => {
    const history = turns({ contextPercent: 10 }, { contextPercent: 20, costUsd: 1 })
    expect(settleFigures(history, 't1', { contextPercent: 25 }).map(s => [s.contextPercent, s.costUsd])).toEqual([[10, undefined], [25, 1]])
    expect(settleFigures(history, 't1', {})).toEqual(history)
    // A compact between turns empties the context; the turn keeps the fill it ended with.
    expect(settleFigures(history, 't1', { contextPercent: 4, costUsd: 0 })).toEqual(history)
    expect(settleFigures(history, 't0', { contextPercent: 99 }).map(s => s.contextPercent)).toEqual([99, 20])
    expect(settleFigures(history, 'unknown', { contextPercent: 99 })).toEqual(history)
    expect(settleFigures([], 't0', { contextPercent: 99 })).toEqual([])
    expect(history[1]?.contextPercent).toBe(20)
  })
})

describe('per turn averages', () => {
  test('need three steps that did not drop', async () => {
    expect(contextPerTurn([])).toBeNull()
    expect(contextPerTurn(context(10, 20, 30))).toBeNull()
    expect(contextPerTurn(context(10, 16, 22, 28))).toBe(6)
    expect(contextPerTurn(context(10, 10, 10, 10))).toBe(0)
    expect(contextPerTurn(context(10, 20, 30, 5))).toBeNull()
  })

  test('a compact is left out', async () => {
    expect(contextPerTurn(context(60, 70, 20, 24, 34))).toBe(8)
  })

  test('a switch to a model with another window is no growth', async () => {
    const wide = [10, 11, 12, 13].map(contextPercent => ({ contextPercent, contextWindow: 1_000_000 }))
    expect(contextPerTurn(turns(...wide, { contextPercent: 65, contextWindow: 200_000 }))).toBe(1)
    expect(settleFigures(turns({ contextPercent: 60, contextWindow: 200_000 }), 't0', { contextPercent: 13, contextWindow: 1_000_000 })[0]?.contextPercent).toBe(13)
  })

  test('steps next to an unknown figure are ignored, never read as zero', async () => {
    expect(contextPerTurn(context(10, undefined, 30, 40))).toBeNull()
    expect(contextPerTurn(context(10, 12, undefined, 50, 54, 60))).toBe(4)
  })

  test('cost uses its own figure', async () => {
    const history = turns({ costUsd: 5 }, { costUsd: 5.5 }, { costUsd: 6 }, { costUsd: 6.5 })
    expect(costPerTurn(history)).toBe(0.5)
    expect(contextPerTurn(history)).toBeNull()
    expect(costPerTurn(history.slice(1))).toBeNull()
  })
})
