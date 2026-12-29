import type { CacheTotals, Measure, Provider } from '../types'
import { BAR_GLYPH, barCells, column, gutter } from './hud'
import { formatSpan, formatTokens, formatUsd, hitRatio, isCacheUnreported, isMetered, shortModel } from './meter'

/**
 * How a piece of a meter row is drawn, matching the HUD's rules: dim labels, one accent for
 * bars, the theme's alert color only when a figure needs you, a muted track for empty cells.
 */
export type Tone = 'label' | 'value' | 'strong' | 'accent' | 'track' | 'alert' | 'dim'

/** One run of text in one tone. */
export type Cell = { readonly text: string; readonly tone: Tone }

/** One HUD line of the meter group; `key` is stable for the renderer. */
export type MeterRow = { readonly key: string; readonly cells: readonly Cell[] }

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
/** Idle time below this is not worth showing. */
export const IDLE_SHOWN_FROM_MS = 60_000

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

const bar = (percent: number, width: number, tone: Tone): readonly Cell[] => {
  const { filled, empty } = barCells(percent / 100, width)
  const cells: Cell[] = []
  if (filled > 0) cells.push({ text: BAR_GLYPH.repeat(filled), tone })
  if (empty > 0) cells.push({ text: BAR_GLYPH.repeat(empty), tone: 'track' })
  return cells
}

/** The model and who serves it, `opus 5.5 · plan`; null before the first measurement. */
export const modelNote = (view: MeterView): string | null => {
  if (view.measure === null) return null
  const name = view.modelId === null ? '' : shortModel(view.modelId)
  return [name, PROVIDER_TAGS[view.provider]].filter(part => part !== '').join(' · ')
}

const contextRow = (measure: Measure, barWidth: number): MeterRow => {
  const percent = measure.tokens === undefined ? undefined : measure.percent
  const tone: Tone = percent !== undefined && percent >= CONTEXT_ALERT_PERCENT ? 'alert' : 'accent'
  const fraction = measure.window > 0 ? `  ${measure.tokens === undefined ? '—' : formatTokens(measure.tokens)}/${formatTokens(measure.window)}` : ''
  return {
    key: 'meter-context',
    cells: [
      { text: gutter('context'), tone: 'label' },
      { text: `${column(percent === undefined ? '–' : String(Math.round(percent)), 3)}${percent === undefined ? ' ' : '%'} `, tone: tone === 'alert' ? 'alert' : 'strong' },
      ...bar(percent ?? 0, barWidth, tone),
      ...(fraction === '' ? [] : [{ text: fraction, tone: 'dim' as const }]),
    ],
  }
}

const cacheRow = (view: MeterView): MeterRow => {
  const label: Cell = { text: gutter('cache'), tone: 'label' }
  if (isCacheUnreported(view.cache)) return { key: 'meter-cache', cells: [label, { text: 'not reported', tone: 'alert' }] }
  const ratio = hitRatio(view.cache)
  // The engine's own expiry beats guessing from idle time; it only matters between turns.
  const isWarmKnown = view.idleMs !== null && !view.isCold && view.cacheLeftMs !== undefined
  const idle: Cell[] = isWarmKnown
    ? [{ text: `  warm ${formatSpan(view.cacheLeftMs ?? 0)} more`, tone: 'dim' }]
    : view.idleMs === null || view.idleMs < IDLE_SHOWN_FROM_MS
    ? []
    : [
        { text: `  idle ${formatSpan(view.idleMs)}`, tone: 'dim' },
        ...(view.isCold ? [{ text: ' cold', tone: 'accent' as const }] : []),
      ]
  return {
    key: 'meter-cache',
    // Four cells, so its percent stands under the context's.
    cells: [
      label,
      { text: ratio === null ? column('–', 3) : column(`${Math.round(ratio * 100)}%`, 4), tone: 'strong' },
      ...(ratio === null ? [] : [{ text: ' reused', tone: 'dim' as const }]),
      ...idle,
    ],
  }
}

/** The session's estimated cost where it is billed by use, else ''. */
export const costNoteFor = (view: MeterView): string =>
  isMetered(view.provider) && view.measure?.costUsd !== undefined ? `${formatUsd(view.measure.costUsd)} est` : ''

/**
 * The meter's shared rows, context then cache; the tabs add plan windows and cost their own way.
 * Nothing before the first measurement, so the HUD does not grow empty rows. Every row is
 * one line; the renderer truncates rather than wraps, so the row count stays exact.
 */
export const meterRows = (view: MeterView, barWidth: number): readonly MeterRow[] =>
  view.measure === null ? [] : [contextRow(view.measure, barWidth), cacheRow(view)]
