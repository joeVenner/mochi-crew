import type { Bug, CrewStats, SceneSetting, TurnSample, Worker } from '../types'
import { ACHIEVEMENTS } from './achievements'
import type { HudCell } from './charts'
import { percentColumns, pips, resultStrip, shareBar, sparkline } from './charts'
import { MAX_VISIBLE_WORKERS } from './crew'
import { levelOf } from './game'
import { BAR_GLYPH, GUTTER, barCells, barWidthFor, column, comboBadge, crewSummary, gutter, vitalNote } from './hud'
import { workerNote } from './mascot'
import { hitRatio, isCacheUnreported } from './meter'
import type { MeterView } from './meterRows'
import { CONTEXT_ALERT_PERCENT, meterRows } from './meterRows'
import { MISSIONS } from './missions'
import { ROLE_INFO, roleFor } from './roles'
import { SCENE_ROWS } from './sprite'
import type { SceneSize } from './sprite'
import { formatDuration } from './turn'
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

/** A meter row by its key, ranked for this tab; none while the meter has nothing to say. */
const meterRow = (view: MeterView, columns: number, key: string, rank: number): readonly HudRow[] =>
  meterRows(view, gaugeWidth(columns)).filter(row => row.key === key).map(row => ({ ...row, rank }))

/** Everything the Now tab draws from. */
export type NowView = {
  readonly bug: Bug | null
  readonly crew: readonly Worker[]
  readonly meter: MeterView
  /** The file in hand or last touched, as one line. */
  readonly filesLine: string | null
  readonly isFileLive: boolean
  readonly missionLine: string
  readonly missionCount: string
  readonly journalLine: string | null
}

const crewRows = (crew: readonly Worker[]): readonly HudRow[] => [
  ...crew.slice(0, MAX_VISIBLE_WORKERS).map((worker): HudRow => {
    const role = ROLE_INFO[roleFor(worker.type)]
    return {
      key: worker.id,
      rank: 8,
      workerId: worker.id,
      cells: [{ text: gutter(role.tag), tone: 'value' }, { text: role.title, tone: 'value' }, { text: ` · ${workerNote(worker)}`, tone: 'dim' }],
    }
  }),
  ...(crew.length > MAX_VISIBLE_WORKERS
    ? [{ key: 'crew-more', rank: 7, cells: [{ text: `${gutter('')}+${crew.length - MAX_VISIBLE_WORKERS} more on the crew`, tone: 'dim' as const }] }]
    : []),
]

/** The Now tab: what is happening and what needs you. A crew that doesn't fit folds into one line. */
export const nowRows = (view: NowView, columns: number, budget: number): readonly HudRow[] => {
  const summary = crewSummary(view.crew)
  const build = (crew: readonly HudRow[]): readonly HudRow[] => [
    ...(view.bug === null ? [] : [{ key: 'bug', rank: 9, cells: [label('bug'), { text: `${view.bug.command} failed`, tone: 'alert' as const }] }]),
    ...crew,
    ...meterRow(view.meter, columns, 'meter-context', 7),
    ...(view.filesLine === null ? [] : [{ key: 'files', rank: 6, cells: [label('files'), { text: view.filesLine, tone: view.isFileLive ? 'accent' as const : 'value' as const }] }]),
    { key: 'next', rank: 5, cells: [label('goal'), { text: view.missionLine, tone: 'value' }, { text: `  ${view.missionCount} done`, tone: 'dim' }] },
    ...(view.journalLine === null ? [] : [{ key: 'log', rank: 4, cells: [label('so far'), { text: view.journalLine, tone: 'dim' as const }] }]),
  ]
  const full = build(crewRows(view.crew))
  if (summary === null || full.length <= budget) return fitRows(full, budget)
  return fitRows(build([{ key: 'crew', rank: 8, cells: [label('crew'), { text: summary, tone: 'value' }] }]), budget)
}

export type SessionTotals = { readonly turns: number; readonly edits: number; readonly shipped: number; readonly workingMs: number }

/** Everything the Stats tab draws from. */
export type StatsView = {
  readonly meter: MeterView
  /** Context fill after each change, oldest first. */
  readonly contextTrail: readonly number[]
  readonly history: readonly TurnSample[]
  /** Whole-session figures: the history keeps only the latest turns. */
  readonly totals: SessionTotals
}

const CONTEXT_CHART_ROWS = 3
/** Room kept right of a chart for its note. */
const CHART_NOTE = 12

const chartWidth = (columns: number): number => Math.max(8, Math.min(40, columns - 2 - GUTTER - CHART_NOTE))

const contextChart = (trail: readonly number[], width: number): readonly HudRow[] =>
  // One point is a figure, not a trend, and the gauge above already shows it.
  trail.length < 2 ? [] : percentColumns(trail, width, CONTEXT_CHART_ROWS, CONTEXT_ALERT_PERCENT).map((cells, index) => ({
    key: `context-chart-${index}`,
    rank: 3,
    cells: [label(index === 0 ? 'trend' : ''), ...cells, ...(index === 0 ? [{ text: '  of 100%', tone: 'dim' as const }] : [])],
  }))

const cacheMix = (view: MeterView, width: number): readonly HudRow[] => {
  const { read, write, uncached } = view.cache
  const ratio = hitRatio(view.cache)
  if (ratio === null || isCacheUnreported(view.cache)) return []
  const bar = shareBar([
    { value: read, glyph: '█', tone: 'accent' },
    { value: write, glyph: '▒', tone: 'accent' },
    { value: uncached, glyph: '░', tone: 'dim' },
  ], width)
  return [
    { key: 'cache-mix', rank: 5, cells: [label('input'), ...bar] },
    {
      key: 'cache-legend',
      rank: 5,
      cells: [
        { text: `${gutter('')}█`, tone: 'accent' }, { text: ' cached ', tone: 'dim' },
        { text: '▒', tone: 'accent' }, { text: ' stored ', tone: 'dim' },
        { text: '░ new', tone: 'dim' },
      ],
    },
  ]
}

const historyRows = (history: readonly TurnSample[], totals: SessionTotals, width: number): readonly HudRow[] => {
  if (history.length === 0) return []
  const durations = history.map(sample => sample.durationMs)
  const average = totals.workingMs / Math.max(1, totals.turns)
  const edits = history.map(sample => sample.edits)
  return [
    { key: 'turns', rank: 6, cells: [label('turns'), ...sparkline(durations, width), { text: `  avg ${formatDuration(average)}`, tone: 'dim' }] },
    { key: 'edits', rank: 4, cells: [label('edits'), ...sparkline(edits, width), { text: `  ${totals.edits} total`, tone: 'dim' }] },
    {
      key: 'results',
      rank: 6,
      cells: [
        label('results'),
        ...resultStrip(history.map(({ outcome, edits: count }) => ({ outcome, hasShipped: count > 0 })), width),
        { text: `  ${totals.shipped} shipped`, tone: 'dim' },
      ],
    },
  ]
}

/** The Stats tab: the session meter, then charts over this session's turns. */
export const statsRows = ({ meter, contextTrail, history, totals }: StatsView, columns: number, budget: number): readonly HudRow[] => {
  const width = chartWidth(columns)
  const rows = [
    ...meterRow(meter, columns, 'meter-model', 4),
    ...meterRow(meter, columns, 'meter-context', 9),
    ...contextChart(contextTrail, width),
    ...meterRow(meter, columns, 'meter-cache', 8),
    ...cacheMix(meter, width),
    ...meterRow(meter, columns, 'meter-limits', 8),
    ...meterRow(meter, columns, 'meter-cost', 7),
    ...historyRows(history, totals, width),
  ]
  if (rows.length === 0) return [{ key: 'stats-empty', rank: 9, cells: [{ text: 'Charts start after Claude’s first reply.', tone: 'dim' }] }]
  // A slice of a chart, or a bar without its legend, misleads: those groups stay whole or go.
  const isCut = (kept: readonly HudRow[], prefix: string): boolean => {
    const count = (list: readonly HudRow[]) => list.filter(row => row.key.startsWith(prefix)).length
    return count(kept) < count(rows)
  }
  const kept = fitRows(rows, budget)
  const cut = ['context-chart-', 'cache-'].filter(prefix => isCut(kept, prefix))
  return kept.filter(row => !cut.some(prefix => row.key.startsWith(prefix)))
}

/** Everything the Mochi tab draws from. */
export type MochiView = {
  readonly stats: CrewStats
  readonly mood: number
  readonly energy: number
  readonly badges: number
  readonly missionsDone: number
}

/** The Mochi tab: level, wellbeing, streak, badges and missions. */
export const mochiRows = ({ stats, mood, energy, badges, missionsDone }: MochiView, columns: number, budget: number): readonly HudRow[] => {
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
  ], budget)
}

/** A titled part of the overview; `about` says in plain words what its figures mean. */
type Section = { readonly key: string; readonly title: string; readonly about: string; readonly rows: readonly HudRow[] }

const sectionRows = ({ key, title, about, rows }: Section): readonly HudRow[] => [
  { key: `${key}-gap`, rank: 0, cells: [{ text: ' ', tone: 'dim' }] },
  { key: `${key}-title`, rank: 0, cells: [{ text: title, tone: 'strong' }, { text: `  ${about}`, tone: 'dim' }] },
  ...rows,
]

/** Everything the Now tab draws from in a pane with room to spare. */
export type OverviewView = {
  readonly now: NowView
  readonly stats: StatsView
  readonly mochi: MochiView
  /** How to reach the keys, or null while the pane already has them. */
  readonly help: string | null
}

/**
 * The Now tab in a tall pane: what is happening, then the other tabs' figures under plain titles,
 * each part whole or not at all. Parts give way from the last one up, and the trend chart takes
 * only rows nothing else wants, so what shows never swaps around as figures arrive.
 */
export const overviewRows = ({ now, stats, mochi, help }: OverviewView, columns: number, budget: number): readonly HudRow[] => {
  const all = Number.POSITIVE_INFINITY
  const usage = statsRows({ ...stats, history: [] }, columns, all).filter(row => row.key !== 'meter-context' && row.key !== 'stats-empty')
  const turns = historyRows(stats.history, stats.totals, chartWidth(columns))
  const sections: readonly Section[] = [
    { key: 'usage', title: 'Usage', about: 'what this chat uses', rows: usage },
    { key: 'turns', title: 'Turns', about: 'one mark per reply, newest on the right', rows: turns },
    // The goal line above already counts the goals.
    { key: 'mochi', title: 'Mochi', about: 'grows as work gets done', rows: mochiRows(mochi, columns, all).filter(row => row.key !== 'goals') },
    { key: 'help', title: 'Keys', about: help ?? '', rows: [] },
  ].filter(section => section.rows.length > 0 || (section.key === 'help' && help !== null))
  const isTrend = (row: HudRow): boolean => row.key.startsWith('context-chart-')
  const rows = [...nowRows(now, columns, budget)]
  for (const section of sections) {
    const next = sectionRows(section)
    if ([...rows, ...next].filter(row => !isTrend(row)).length > budget) break
    rows.push(...next)
  }
  return rows.length <= budget ? rows : rows.filter(row => !isTrend(row))
}
