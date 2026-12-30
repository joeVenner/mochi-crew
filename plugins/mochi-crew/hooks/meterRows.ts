import type { CacheTotals, Measure, Provider } from '../types'
import { formatUsd, isMetered, shortModel } from './meter'

/**
 * How a piece of a meter row is drawn, matching the HUD's rules: dim labels, one accent for
 * bars, the theme's alert color only when a figure needs you, a muted track for empty cells.
 */
export type Tone = 'label' | 'value' | 'strong' | 'accent' | 'track' | 'alert' | 'dim'

/** One run of text in one tone. */
export type Cell = { readonly text: string; readonly tone: Tone }

/** Everything the meter rows show, already read from the session. */
export type MeterView = {
  readonly modelId: string | null
  readonly provider: Provider
  readonly measure: Measure | null
  readonly cache: CacheTotals
  /** Time since the last main-thread turn ended, null before one or while a turn runs. */
  readonly idleMs: number | null
  /** Whether the prompt cache has certainly expired. */
  readonly isCold: boolean
  /** Time until the cache expires, as the engine reports it; absent when it does not say. */
  readonly cacheLeftMs?: number
}

/** Context fill that turns the row to the alert color: auto-compact is close. */
export const CONTEXT_ALERT_PERCENT = 85
/** Plan window use that turns its row to the alert color. */
export const LIMIT_ALERT_PERCENT = 90
/** Short provider tags beside the model: who serves the session, in the HUD's lowercase voice. */
const PROVIDER_TAGS: Readonly<Record<Provider, string>> = {
  subscription: 'plan',
  'api-key': 'api key',
  anthropic: 'claude',
  bedrock: 'bedrock',
  vertex: 'vertex',
  foundry: 'foundry',
  'anthropic-aws': 'aws',
  gateway: 'gateway',
  unknown: '',
}

/** The model and who serves it, `opus 5.5 · plan`; null before the first measurement. */
export const modelNote = (view: MeterView): string | null => {
  if (view.measure === null) return null
  const name = view.modelId === null ? '' : shortModel(view.modelId)
  return [name, PROVIDER_TAGS[view.provider]].filter(part => part !== '').join(' · ')
}

/** The session's estimated cost where it is billed by use, else ''. */
export const costNoteFor = (view: MeterView): string =>
  isMetered(view.provider) && view.measure?.costUsd !== undefined ? `${formatUsd(view.measure.costUsd)} est` : ''
