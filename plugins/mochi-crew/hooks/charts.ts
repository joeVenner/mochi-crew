import { barCells } from './hud'
import type { Cell as MeterCell, Tone } from './meterRows'

/** The meter's tones plus one for good news: a turn that shipped, lines added. */
export type HudTone = Tone | 'good'

/** One run of text in one tone, as every HUD row is made of. */
export type HudCell = { readonly text: string; readonly tone: HudTone } | MeterCell

/** `earned` filled marks out of `total`: badges, missions. */
export const pips = (earned: number, total: number): readonly HudCell[] => {
  const { filled, empty } = barCells(total === 0 ? 0 : earned / total, total)
  return [
    ...(filled > 0 ? [{ text: '◆'.repeat(filled), tone: 'accent' as const }] : []),
    ...(empty > 0 ? [{ text: '◇'.repeat(empty), tone: 'dim' as const }] : []),
  ]
}
