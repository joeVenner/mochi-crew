import type { TurnLedger, TurnOutcome, TurnSample } from '../types'

/** Points each chart keeps: more than the widest pane draws, so a long session stays small. */
export const MAX_SAMPLES = 60

const append = <T>(values: readonly T[], value: T): readonly T[] => [...values, value].slice(-MAX_SAMPLES)

/** Adds a finished turn to the history. */
export const addSample = (history: readonly TurnSample[], sample: TurnSample): readonly TurnSample[] => append(history, sample)

/** The clean edits of the turn `turnId`, read before its ledger is settled; 0 when it has none left. */
export const editsOfTurn = (ledger: TurnLedger, turnId: string): number => {
  if (ledger.previous?.turnId === turnId) return ledger.previous.cleanEdits
  if (ledger.settledTurnId === turnId) return 0
  return ledger.turnId === turnId || ledger.turnId === undefined ? ledger.cleanEdits : 0
}

/** A finished turn as the charts keep it. */
export const sampleOf = (outcome: TurnOutcome, durationMs: number, edits: number): TurnSample => ({
  outcome, edits, durationMs: Math.max(0, Math.round(durationMs)),
})

/** Adds a context fill (percent) to its trail; an unknown or unchanged one adds nothing. */
export const addContextPoint = (trail: readonly number[], percent: number | undefined): readonly number[] => {
  if (percent === undefined) return trail
  const rounded = Math.round(percent)
  return trail.at(-1) === rounded ? trail : append(trail, rounded)
}
