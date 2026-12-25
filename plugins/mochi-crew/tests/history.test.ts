import { describe, expect, test } from 'claude-code/testing'

import type { TurnLedger, TurnSample } from '../types'
import { MAX_SAMPLES, addContextPoint, addSample, editsOfTurn, sampleOf } from '../hooks/history'

const ledger = (over: Partial<TurnLedger> = {}): TurnLedger => ({ files: [], cleanEdits: 0, hasGreenTests: false, ...over })

describe('turn history', () => {
  test('appends without touching the old list, and caps at the newest', async () => {
    const empty: readonly TurnSample[] = []
    let history = empty
    for (let i = 0; i < MAX_SAMPLES + 5; i += 1) history = addSample(history, sampleOf('answer', i, 0))
    expect(empty).toEqual([])
    expect(history).toHaveLength(MAX_SAMPLES)
    expect(history[0]?.durationMs).toBe(5)
    expect(history.at(-1)?.durationMs).toBe(MAX_SAMPLES + 4)
  })

  test('a sample rounds its duration and never goes below zero', async () => {
    expect(sampleOf('error', 12.6, 3)).toEqual({ outcome: 'error', durationMs: 13, edits: 3 })
    expect(sampleOf('aborted', -50, 0).durationMs).toBe(0)
  })
})

describe('editsOfTurn', () => {
  test('the current turn, or a ledger with no turn yet', async () => {
    expect(editsOfTurn(ledger({ turnId: 'b', cleanEdits: 4 }), 'b')).toBe(4)
    expect(editsOfTurn(ledger({ cleanEdits: 2 }), 'b')).toBe(2)
  })

  test('the previous turn, after the next one has started', async () => {
    const next = ledger({ turnId: 'b', cleanEdits: 1, previous: ledger({ turnId: 'a', cleanEdits: 7 }) })
    expect(editsOfTurn(next, 'a')).toBe(7)
    expect(editsOfTurn(next, 'b')).toBe(1)
  })

  test('a settled or unknown turn has none', async () => {
    expect(editsOfTurn(ledger({ settledTurnId: 'a', cleanEdits: 3 }), 'a')).toBe(0)
    expect(editsOfTurn(ledger({ turnId: 'b', cleanEdits: 3 }), 'z')).toBe(0)
  })
})

describe('context trail', () => {
  test('adds rounded changes only', async () => {
    const trail: readonly number[] = [10]
    expect(addContextPoint(trail, undefined)).toBe(trail)
    expect(addContextPoint(trail, 10.4)).toBe(trail)
    expect(addContextPoint(trail, 10.6)).toEqual([10, 11])
    expect(addContextPoint([], 0)).toEqual([0])
    expect(addContextPoint([10, 20], 10)).toEqual([10, 20, 10])
    expect(trail).toEqual([10])
  })

  test('caps at the newest points', async () => {
    let trail: readonly number[] = []
    for (let i = 0; i < MAX_SAMPLES + 3; i += 1) trail = addContextPoint(trail, i)
    expect(trail).toHaveLength(MAX_SAMPLES)
    expect(trail[0]).toBe(3)
  })
})
