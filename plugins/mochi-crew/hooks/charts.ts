import type { TurnOutcome } from '../types'
import { barCells } from './hud'
import type { Cell as MeterCell, Tone } from './meterRows'

/** The meter's tones plus one for good news: a turn that shipped, lines added. */
export type HudTone = Tone | 'good'

/** One run of text in one tone, as every HUD row is made of. */
export type HudCell = { readonly text: string; readonly tone: HudTone } | MeterCell

/** Eighths of a cell, lowest first. */
const LEVELS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const
const FULL_CELL = '█'

/** Joins neighbors in one tone, so a chart costs a few text runs instead of one per column. */
export const mergeCells = (cells: readonly HudCell[]): readonly HudCell[] =>
  cells.reduce<HudCell[]>((merged, cell) => {
    const last = merged.at(-1)
    if (last === undefined || last.tone !== cell.tone) return [...merged, cell]
    return [...merged.slice(0, -1), { text: last.text + cell.text, tone: cell.tone }]
  }, [])

/** The newest `width` values; a chart reads left (older) to right (now). */
const newest = <T>(values: readonly T[], width: number): readonly T[] => values.slice(Math.max(0, values.length - width))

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
 * Percentages over time as columns `height` rows tall, on a fixed 0 to 100 scale, top row first.
 * Columns at or past `alertAt` take the alert tone.
 */
export const percentColumns = (values: readonly number[], width: number, height: number, alertAt: number): readonly (readonly HudCell[])[] => {
  const shown = newest(values, width)
  return Array.from({ length: height }, (_, row) => {
    const floor = height - 1 - row
    return mergeCells(shown.map(value => {
      // A small fill still shows a sliver on the bottom row, never nothing.
      const eighths = Math.max(1, Math.round((Math.min(100, Math.max(0, value)) / 100) * height * 8))
      const here = Math.min(8, eighths - floor * 8)
      return { text: here <= 0 ? ' ' : LEVELS[here - 1] ?? FULL_CELL, tone: value >= alertAt ? 'alert' as const : 'accent' as const }
    }))
  })
}

/** One part of a whole, with the glyph that tells it apart without relying on color. */
export type Share = { readonly value: number; readonly glyph: string; readonly tone: HudTone }

/**
 * Parts of a whole on one row of exactly `width` cells (none when the whole is zero). Every
 * non-zero part gets a cell, taken from the largest, so a small share stays visible; only a row
 * with fewer cells than parts leaves some out.
 */
export const shareBar = (shares: readonly Share[], width: number): readonly HudCell[] => {
  const total = shares.reduce((sum, share) => sum + Math.max(0, share.value), 0)
  if (total <= 0 || width <= 0) return []
  const sizes = shares.map(share => (share.value <= 0 ? 0 : Math.max(1, Math.round((share.value / total) * width))))
  // Rounding leaves the row a few cells off: settle them one at a time on whichever part is largest.
  for (let sum = sizes.reduce((all, size) => all + size, 0); sum !== width; sum += sum < width ? 1 : -1) {
    const largest = sizes.indexOf(Math.max(...sizes))
    sizes[largest] = (sizes[largest] ?? 0) + (sum < width ? 1 : -1)
  }
  return shares.flatMap((share, index) => {
    const size = sizes[index] ?? 0
    return size === 0 ? [] : [{ text: share.glyph.repeat(size), tone: share.tone }]
  })
}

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

/** One mark per turn: shipped a change, answered only, stopped by you, or failed. Shape tells them apart as well as color. */
export const resultStrip = (results: readonly TurnResult[], width: number): readonly HudCell[] =>
  mergeCells(newest(results, width).map(({ outcome, hasShipped }) => {
    if (outcome === 'answer') return hasShipped ? { text: '■', tone: 'good' as const } : { text: '□', tone: 'dim' as const }
    return outcome === 'aborted' ? { text: '–', tone: 'dim' as const } : { text: '×', tone: 'alert' as const }
  }))
