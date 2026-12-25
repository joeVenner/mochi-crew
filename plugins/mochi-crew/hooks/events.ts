import type { Bug, Quip } from '../types'
import { provesFixed } from './checks'

/** How long the squash burst plays before the bug is gone for good. */
export const SQUASH_MS = 1200
/** How long a quip stays in the speech bubble. */
export const QUIP_MS = 5000

/** A bug whose command nobody ran again for this long leaves when the next turn starts. */
export const BUG_STALE_MS = 10 * 60_000

/**
 * A failed command spawns a bug, unless one is already on the loose; failing at the same thing
 * again keeps that one fresh. `command` is made safe to show.
 */
export const spawnBug = (bug: Bug | null, failed: Pick<Bug, 'command' | 'checks'>, now: number): Bug => {
  if (bug === null || bug.squashedAt !== undefined) return { ...failed, spawnedAt: now }
  return bug.checks.some(check => failed.checks.includes(check)) ? { ...bug, lastFailedAt: now } : bug
}

/** A command that passes squashes a live bug it proves fixed; anything else returns the same bug. */
export const squashBug = (bug: Bug | null, passedCommand: string, now: number): Bug | null =>
  bug !== null && bug.squashedAt === undefined && provesFixed(bug.checks, passedCommand) ? { ...bug, squashedAt: now } : bug

/** Lets a live bug go once it is stale: the failure was a one-off, so nothing is claimed or paid. */
export const dropStaleBug = (bug: Bug | null, now: number): Bug | null =>
  bug !== null && bug.squashedAt === undefined && now - (bug.lastFailedAt ?? bug.spawnedAt) >= BUG_STALE_MS ? null : bug

/** The bug still worth drawing at `now`: alive, or mid-squash. */
export const visibleBug = (bug: Bug | null, now: number): Bug | null =>
  bug === null || (bug.squashedAt !== undefined && now - bug.squashedAt >= SQUASH_MS) ? null : bug

export const isBugAlive = (bug: Bug | null): boolean => bug !== null && bug.squashedAt === undefined

export type QuipEvent =
  | 'bug' | 'squash' | 'hire' | 'level' | 'achievement' | 'pet' | 'feed' | 'wake' | 'tests' | 'shipped' | 'mission'
  | 'tutor-start' | 'tutor-right' | 'tutor-wrong' | 'tutor-done' | 'tutor-perfect'

const QUIPS: Readonly<Record<QuipEvent, readonly string[]>> = {
  // Calm, short, no exclamation marks: Mochi talks like a colleague, not a cereal box.
  bug: ['Something broke. On it.', 'A bug. Paws ready.', 'That failed. Let’s see why.'],
  squash: ['Fixed.', 'That one won’t be back.', 'Bug gone. Next.'],
  hire: ['Welcome aboard, {}.', 'Good to have you, {}.', '{} joins the crew.'],
  level: ['Level {}.', 'Level {}. Fresh whiskers.'],
  achievement: ['Badge earned: {}.', 'New badge: {}.'],
  pet: ['That tickles.', 'Thanks.'],
  feed: ['Fish. My favorite.', 'Nom.'],
  wake: ['Awake.', 'Just resting my eyes.'],
  tests: ['Tests pass.', 'All green.'],
  shipped: ['Shipped.', 'Another change landed.'],
  mission: ['Mission done: {}.', 'Checked off: {}.'],
  // Tutor lines are fixed local text: model output never reaches a quip. `tutor-done` gets the score, e.g. "3/5".
  'tutor-start': ['Quiz time.', 'Let’s see what stuck.'],
  'tutor-right': ['Right.', 'You know this one.', 'Exactly.'],
  'tutor-wrong': ['Close. Read the why.', 'That one’s tricky.'],
  'tutor-done': ['{} right. Nice work.', 'Round done: {}.'],
  'tutor-perfect': ['Perfect round.', 'You really know this code.'],
}

/**
 * A quip for an event, `{}` filled with `detail`. `seed` picks among the lines
 * so repeats vary without randomness (tests stay deterministic).
 */
export const quipFor = (event: QuipEvent, detail: string, seed: number, now: number): Quip => {
  const lines = QUIPS[event]
  const line = lines[Math.abs(Math.floor(seed)) % lines.length] ?? lines[0] ?? ''
  return { text: line.replace('{}', detail), at: now }
}

/** The quip still showing at `now`, if any. */
export const activeQuip = (quip: Quip | null, now: number): Quip | null =>
  quip !== null && now - quip.at < QUIP_MS ? quip : null
