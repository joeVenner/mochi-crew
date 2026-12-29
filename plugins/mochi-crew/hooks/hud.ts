import type { Worker } from '../types'
import { MAX_VISIBLE_WORKERS } from './crew'
import { ROLE_INFO, roleFor } from './roles'

/**
 * Bars are drawn with a heavy line glyph, not background-colored cells: a background fills
 * the whole line height, so bars on consecutive rows merged into one block.
 */
export const BAR_GLYPH = '━'
const MAX_BAR = 72

/** Width of the label column every HUD row starts with. */
export const GUTTER = 8

/** A row label padded to the gutter, so every value starts in the same column. */
export const gutter = (label: string): string => label.padEnd(GUTTER)

/** A value padded to a fixed width on the left, so numbers line up down the HUD. */
export const column = (value: string, width: number): string => value.padStart(width)

/** How many cells a stat bar gets in a pane `columns` wide: room left after gutter, value and note. */
export const barWidthFor = (columns: number): number => {
  const room = columns - 2 - GUTTER - 5
  // Past the usual 24 cells a bar grows with the pane, but keeps room for a longer note beside it.
  return Math.max(8, Math.min(24, room - 8), Math.min(MAX_BAR, room - 16))
}

/** The filled and empty cells of a bar for `fraction` (clamped to 0–1). */
export const barCells = (fraction: number, width: number): { filled: number; empty: number } => {
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * width)
  return { filled, empty: width - filled }
}

/** Clear space on each side of the HUD, where the pane has it to spare. */
const HUD_MARGIN = 2
const MIN_MARGIN_COLUMNS = 60
/** Wider than this, lines are hard to follow: the HUD then stays centered. */
const MAX_HUD_COLUMNS = 110

/** The HUD's width under the scene: the same on every tab, with an even margin on both sides. */
export const hudWidthFor = (paneColumns: number): number =>
  paneColumns < MIN_MARGIN_COLUMNS ? paneColumns : Math.min(MAX_HUD_COLUMNS, paneColumns - 2 * HUD_MARGIN)

/** The line under the tabs, from one edge of the HUD's text to the other. */
export const hudRule = (columns: number): string => '─'.repeat(Math.max(10, columns - 2))

/** A thin rule between HUD groups, a little narrower than the pane. */
export const ruleFor = (columns: number): string => '─'.repeat(Math.max(10, Math.min(62, columns - 2)))

/** A word after a vital only when it needs attention. */
export const vitalNote = (value: number): string => (value < 25 ? 'low' : '')

/** The streak for its row; nothing below a streak of 2. */
export const comboBadge = (combo: number): string => (combo > 1 ? `x${combo}` : '')

/** The crew row's value in a compact pane: `EXP DEV +1`, or null with nobody on stage. */
export const crewSummary = (onStage: readonly Worker[]): string | null => {
  if (onStage.length === 0) return null
  const shown = onStage.slice(0, MAX_VISIBLE_WORKERS).map(worker => ROLE_INFO[roleFor(worker.type)].tag).join(' ')
  const more = onStage.length - MAX_VISIBLE_WORKERS
  return `${shown}${more > 0 ? ` +${more}` : ''}`
}
