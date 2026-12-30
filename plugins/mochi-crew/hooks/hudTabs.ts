import type { CrewStats, SceneSetting } from '../types'
import { ACHIEVEMENTS } from './achievements'
import type { HudCell } from './charts'
import { pips } from './charts'
import { levelOf } from './game'
import { BAR_GLYPH, barCells, barWidthFor, column, comboBadge, gutter, vitalNote } from './hud'
import { MISSIONS } from './missions'
import { SCENE_ROWS } from './sprite'
import type { SceneSize } from './sprite'
import { MIN_SCENE_WIDTH, sceneWidthFor } from './world'

/** One HUD line. In a short pane the lowest `rank` goes first. `workerId` colors its label like the kitten's hat. */
export type HudRow = { readonly key: string; readonly cells: readonly HudCell[]; readonly rank: number; readonly workerId?: string }

/** The rows that fit in `budget`, least important dropped first (the later of two equals), order kept. */
export const fitRows = (rows: readonly HudRow[], budget: number): readonly HudRow[] => {
  if (rows.length <= budget) return rows
  const kept = new Set(
    rows.map((row, index) => ({ index, rank: row.rank }))
      .sort((a, b) => b.rank - a.rank || a.index - b.index)
      .slice(0, Math.max(0, budget))
      .map(({ index }) => index),
  )
  return rows.filter((_, index) => kept.has(index))
}

/** Lines a row of controls wraps to: each `key: label` with `gap` cells between, in `columns`. */
export const wrappedRows = (labels: readonly string[], columns: number, gap: number): number => {
  let rows = labels.length === 0 ? 0 : 1
  let used = 0
  for (const label of labels) {
    const needed = used === 0 ? label.length : used + gap + label.length
    if (needed > columns && used > 0) {
      rows += 1
      used = label.length
    } else {
      used = needed
    }
  }
  return rows
}

/** Rows a tab wants before the full scene may take its extra ones. */
const COMFORTABLE_ROWS = 8
/** Fewer rows than this and the scene gives way to the figures. */
const MIN_BODY_ROWS = 3

/** How the pane is split: which scene to draw, if any, and the rows left for the tab. */
export type PanePlan = { readonly scene: SceneSize | null; readonly bodyBudget: number }

/**
 * Splits a pane of `paneRows` between the scene, `chromeRows` of status, tabs and controls, and the
 * tab. The same for every tab, so switching never makes the scene jump.
 */
export const planPane = (paneRows: number, chromeRows: number, setting: SceneSetting, canDrawScene: boolean): PanePlan => {
  const left = paneRows - chromeRows
  const sizes: readonly SceneSize[] = !canDrawScene || setting === 'off' ? [] : setting === 'small' ? ['mini'] : ['full', 'mini']
  const scene = sizes.find(size => left - SCENE_ROWS[size] >= (size === 'full' ? COMFORTABLE_ROWS : MIN_BODY_ROWS)) ?? null
  return { scene, bodyBudget: Math.max(1, left - (scene === null ? 0 : SCENE_ROWS[scene])) }
}

/** Cells between the scene and the figures beside it. */
export const BESIDE_GAP = 2
/** Narrower than this, the tabs and gauges no longer read well next to the scene. */
export const MIN_BESIDE_HUD_COLUMNS = 46
/** An inline pane pushes the conversation up, so it stops here however many rows it is offered. */
const MAX_BESIDE_ROWS = 16

export type BesidePlan = PanePlan & { readonly sceneColumns: number; readonly hudColumns: number }

/**
 * An inline pane, above the prompt, is wide and short: the small scene stands left of the figures
 * instead of taking their rows. Null when it is too narrow or short for that, or no scene is drawn.
 */
export const planBeside = (columns: number, paneRows: number, chromeRows: number, setting: SceneSetting): BesidePlan | null => {
  const room = columns - BESIDE_GAP - MIN_BESIDE_HUD_COLUMNS
  if (setting === 'off' || room < MIN_SCENE_WIDTH || paneRows < SCENE_ROWS.mini) return null
  const sceneColumns = sceneWidthFor(room)
  return {
    scene: 'mini',
    bodyBudget: Math.max(1, Math.min(paneRows, MAX_BESIDE_ROWS) - chromeRows),
    sceneColumns,
    hudColumns: columns - BESIDE_GAP - sceneColumns,
  }
}

/** A gauge's bar in a pane `columns` wide, leaving room for the longest note (`620k/1M`). */
const gaugeWidth = (columns: number): number => barWidthFor(columns - 1)

const label = (name: string): HudCell => ({ text: gutter(name), tone: 'label' })

const gauge = (name: string, value: number, fraction: number, width: number, note: HudCell | null): readonly HudCell[] => {
  const { filled, empty } = barCells(fraction, width)
  return [
    label(name),
    { text: `${column(String(value), 3)}  `, tone: 'strong' },
    ...(filled > 0 ? [{ text: BAR_GLYPH.repeat(filled), tone: 'accent' as const }] : []),
    ...(empty > 0 ? [{ text: BAR_GLYPH.repeat(empty), tone: 'track' as const }] : []),
    ...(note === null ? [] : [note]),
  ]
}

/** Everything the Mochi tab draws from. */
export type MochiView = {
  readonly stats: CrewStats
  readonly mood: number
  readonly energy: number
  readonly badges: number
  readonly missionsDone: number
  /** The next open goal, in words. */
  readonly nextMission: string
}

/** The Mochi tab: level, wellbeing, streak, badges and missions. */
export const mochiRows = ({ stats, mood, energy, badges, missionsDone, nextMission }: MochiView, columns: number, budget: number): readonly HudRow[] => {
  const width = gaugeWidth(columns)
  const { level, intoLevel, needed } = levelOf(stats.xp)
  const vital = (name: string, value: number): HudRow => {
    const note = vitalNote(value)
    return { key: name, rank: 8, cells: gauge(name, value, value / 100, width, note === '' ? null : { text: `  ${note}`, tone: 'alert' }) }
  }
  return fitRows([
    { key: 'level', rank: 9, cells: gauge('level', level, intoLevel / needed, width, { text: `  ${intoLevel}/${needed}`, tone: 'dim' }) },
    vital('mood', mood),
    vital('energy', energy),
    { key: 'streak', rank: 5, cells: [label('streak'), { text: column(comboBadge(stats.combo) || '–', 3), tone: stats.combo > 1 ? 'accent' : 'dim' }, { text: `  ${stats.edits} edits all-time`, tone: 'dim' }] },
    { key: 'badges', rank: 6, cells: [label('badges'), ...pips(badges, ACHIEVEMENTS.length), { text: `  ${badges}/${ACHIEVEMENTS.length}`, tone: 'dim' }] },
    { key: 'goals', rank: 4, cells: [label('goals'), ...pips(missionsDone, MISSIONS.length), { text: `  ${missionsDone}/${MISSIONS.length} this session`, tone: 'dim' }] },
    { key: 'next', rank: 3, cells: [label(''), { text: missionsDone < MISSIONS.length ? `next: ${nextMission}` : nextMission, tone: 'dim' }] },
  ], budget)
}
