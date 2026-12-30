import { describe, expect, test } from 'claude-code/testing'

import type { Measure } from '../types'
import { modelNote } from '../hooks/meterRows'
import type { MeterView } from '../hooks/meterRows'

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

describe('meter notes', () => {
  test('the model note names the model and who serves it', async () => {
    expect(modelNote(view({ measure: null }))).toBeNull()
    expect(modelNote(view())).toBe('opus 5.5 · api key')
    expect(modelNote(view({ provider: 'subscription' }))).toBe('opus 5.5 · plan')
    expect(modelNote(view({ provider: 'unknown' }))).toBe('opus 5.5')
    expect(modelNote(view({ modelId: null }))).toBe('api key')
  })

  test('Foundry and Bedrock ids read short; deployment names stay', async () => {
    expect(modelNote(view({ provider: 'bedrock', modelId: 'us.anthropic.claude-sonnet-4-5-20250929-v1:0' }))).toBe('sonnet 4.5 · bedrock')
    expect(modelNote(view({ provider: 'foundry', modelId: 'team-opus-prod' }))).toBe('team-opus-prod · foundry')
  })
})
