import type { TurnOutcome } from '../types'
import { barCells } from './hud'
import type { Cell as MeterCell, Tone } from './meterRows'

/** The meter's tones plus one for good news: a turn that shipped, lines added. */
export type HudTone = Tone | 'good'

/** One run of text in one tone, as every HUD row is made of. */
export type HudCell = { readonly text: string; readonly tone: HudTone } | MeterCell

/** Eighths of a cell, lowest first. */
const LEVELS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const

/** Joins neighbors in one tone, so a chart costs a few text runs instead of one per column. */
export const mergeCells = (cells: readonly HudCell[]): readonly HudCell[] =>
  cells.reduce<HudCell[]>((merged, cell) => {
    const last = merged.at(-1)
    if (last === undefined || last.tone !== cell.tone) return [...merged, cell]
    return [...merged.slice(0, -1), { text: last.text + cell.text, tone: cell.tone }]
  }, [])

/** The newest `width` values; a chart reads left (older) to right (now). */
export const newest = <T>(values: readonly T[], width: number): readonly T[] => values.slice(Math.max(0, values.length - Math.max(0, width)))

/**
 * One row of small bars, scaled from zero to the largest value shown. A zero is a dim baseline,
 * so a quiet turn reads apart from a short one. The tallest bar stops short of the full cell, or
 * two sparklines on neighboring rows would touch.
 */
export const sparkline = (values: readonly number[], width: number): readonly HudCell[] => {
  const shown = newest(values, width)
  const max = Math.max(0, ...shown)
  return mergeCells(shown.map(value => {
    if (value <= 0 || max === 0) return { text: LEVELS[0], tone: 'track' as const }
    const level = Math.min(6, Math.max(0, Math.ceil((value / max) * 7) - 1))
    return { text: LEVELS[level] ?? LEVELS[0], tone: 'accent' as const }
  }))
}

/**
 * One row of small bars on a fixed 0 to 100 scale, so a half-full context looks half full. A turn
 * without a figure keeps its column as a dot; bars at or past `alertAt` take the alert tone.
 */
export const percentLine = (values: readonly (number | undefined)[], width: number, alertAt: number): readonly HudCell[] =>
  mergeCells(newest(values, width).map(value => {
    if (value === undefined) return { text: '·', tone: 'track' as const }
    const level = Math.min(6, Math.max(0, Math.ceil((value / 100) * 7) - 1))
    return { text: LEVELS[level] ?? LEVELS[0], tone: value >= alertAt ? 'alert' as const : 'accent' as const }
  }))

/** `earned` filled marks out of `total`: badges, missions. */
export const pips = (earned: number, total: number): readonly HudCell[] => {
  const { filled, empty } = barCells(total === 0 ? 0 : earned / total, total)
  return [
    ...(filled > 0 ? [{ text: '◆'.repeat(filled), tone: 'accent' as const }] : []),
    ...(empty > 0 ? [{ text: '◇'.repeat(empty), tone: 'dim' as const }] : []),
  ]
}

/** How one turn went, for its mark in the results strip. */
export type TurnResult = { readonly outcome: TurnOutcome; readonly hasShipped: boolean }

/** How a turn ended, as the strip and its legend tell them apart: by shape as well as color. */
export type ResultKind = 'shipped' | 'answer' | 'stopped' | 'failed'

export const RESULT_MARKS: Readonly<Record<ResultKind, HudCell>> = {
  shipped: { text: '■', tone: 'good' },
  answer: { text: '□', tone: 'dim' },
  stopped: { text: '–', tone: 'dim' },
  failed: { text: '×', tone: 'alert' },
}

/** Shipped a change, answered only, stopped by you, or failed. */
export const resultKind = ({ outcome, hasShipped }: TurnResult): ResultKind => {
  if (outcome === 'answer') return hasShipped ? 'shipped' : 'answer'
  return outcome === 'aborted' ? 'stopped' : 'failed'
}

/** One mark per turn. */
export const resultStrip = (results: readonly TurnResult[], width: number): readonly HudCell[] =>
  mergeCells(newest(results, width).map(result => RESULT_MARKS[resultKind(result)]))
