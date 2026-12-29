import type { Measure, TurnFigures, TurnLedger, TurnOutcome, TurnSample } from '../types'

/** Turns the charts keep: more than the widest pane draws, so a long session stays small. */
export const MAX_SAMPLES = 60

/** Adds a finished turn to the history. */
export const addSample = (history: readonly TurnSample[], sample: TurnSample): readonly TurnSample[] =>
  [...history, sample].slice(-MAX_SAMPLES)

/** The clean edits of the turn `turnId`, read before its ledger is settled; 0 when it has none left. */
export const editsOfTurn = (ledger: TurnLedger, turnId: string): number => {
  if (ledger.previous?.turnId === turnId) return ledger.previous.cleanEdits
  if (ledger.settledTurnId === turnId) return 0
  return ledger.turnId === turnId || ledger.turnId === undefined ? ledger.cleanEdits : 0
}

/** The figures of a measurement that a turn is charted with; none before the first one. */
export const figuresOf = (measure: Measure | null): TurnFigures => ({
  ...(measure?.percent === undefined ? {} : { contextPercent: measure.percent, contextWindow: measure.window }),
  ...(measure?.costUsd === undefined ? {} : { costUsd: measure.costUsd }),
})

/** A finished turn as the charts keep it. */
export const sampleOf = (turnId: string, outcome: TurnOutcome, durationMs: number, edits: number, figures: TurnFigures): TurnSample => ({
  turnId, outcome, edits, durationMs: Math.max(0, Math.round(durationMs)), ...figures,
})

/**
 * Brings the turn `turnId` up to date with the first measurement after it ended, as its last
 * response is often measured only then. Any other turn is left alone. A figure that fell is a
 * compact or a reset since, not that turn's own; on another window the two don't compare.
 */
export const settleFigures = (history: readonly TurnSample[], turnId: string, figures: TurnFigures): readonly TurnSample[] =>
  history.map(sample => {
    if (sample.turnId !== turnId) return sample
    const { contextPercent, contextWindow, costUsd } = figures
    const isContextNews = contextPercent !== undefined
      && (contextWindow !== sample.contextWindow || contextPercent > (sample.contextPercent ?? -1))
    return {
      ...sample,
      ...(isContextNews ? { contextPercent, contextWindow } : {}),
      ...(costUsd !== undefined && costUsd > (sample.costUsd ?? -1) ? { costUsd } : {}),
    }
  })

/** Fewer steps from turn to turn than this make an average that jumps around. */
const MIN_STEPS = 3

/** The average of what each turn added; a turn that dropped (a compact, a reset) or can't be compared is null. */
const averageStep = (history: readonly TurnSample[], stepOf: (before: TurnSample, after: TurnSample) => number | null): number | null => {
  const steps = history.flatMap((after, index) => {
    const before = history[index - 1]
    const step = before === undefined ? null : stepOf(before, after)
    return step === null || step < 0 ? [] : [step]
  })
  return steps.length < MIN_STEPS ? null : steps.reduce((sum, step) => sum + step, 0) / steps.length
}

/** Context points a turn adds on average, compacts and switches to another window left out; null until enough turns say so. */
export const contextPerTurn = (history: readonly TurnSample[]): number | null =>
  averageStep(history, (before, after) =>
    before.contextPercent === undefined || after.contextPercent === undefined || before.contextWindow !== after.contextWindow
      ? null
      : after.contextPercent - before.contextPercent)

/** Dollars a turn costs on average, from the turns seen here: a resumed session's earlier cost stays out. */
export const costPerTurn = (history: readonly TurnSample[]): number | null =>
  averageStep(history, (before, after) =>
    before.costUsd === undefined || after.costUsd === undefined ? null : after.costUsd - before.costUsd)
