import { describe, expect, test } from 'claude-code/testing'

import { ACHIEVEMENTS, achievementList, newlyUnlocked, parseUnlocked } from '../hooks/achievements'
import { checksOf, provesFixed } from '../hooks/checks'
import { BUG_STALE_MS, QUIP_MS, SQUASH_MS, activeQuip, dropStaleBug, isBugAlive, quipFor, spawnBug, squashBug, visibleBug } from '../hooks/events'

const failed = (command: string) => ({ command, checks: checksOf(command) })

describe('bugs', () => {
  test('a failure spawns one bug; more failures keep the same bug', async () => {
    const first = spawnBug(null, failed('npm test'), 10)
    expect(first).toEqual({ command: 'npm test', checks: ['npm test'], spawnedAt: 10 })
    expect(spawnBug(first, failed('make'), 20)).toBe(first)
  })

  test('a passing re-run squashes a live bug once; a new failure brings a new one', async () => {
    const live = spawnBug(null, failed('npm test'), 10)
    expect(squashBug(live, 'ls -la', 40)).toBe(live)
    const squashed = squashBug(live, 'npm test', 50)
    expect(squashed?.squashedAt).toBe(50)
    expect(isBugAlive(squashed)).toBe(false)
    expect(squashBug(squashed, 'npm test', 60)).toBe(squashed)
    expect(squashBug(null, 'npm test', 60)).toBeNull()
    expect(spawnBug(squashed, failed('make'), 70)).toEqual({ command: 'make', checks: ['make'], spawnedAt: 70 })
  })

  test('a bug nobody came back to leaves unpaid once stale', async () => {
    const live = spawnBug(null, failed('python3 once.py'), 0)
    expect(dropStaleBug(live, BUG_STALE_MS - 1)).toBe(live)
    expect(dropStaleBug(live, BUG_STALE_MS)).toBeNull()
    // Failing again at the same thing keeps it; failing at another thing does not.
    const retried = spawnBug(live, failed('python3 once.py'), BUG_STALE_MS - 1)
    expect(retried.spawnedAt).toBe(0)
    expect(dropStaleBug(retried, BUG_STALE_MS)).toBe(retried)
    expect(dropStaleBug(spawnBug(live, failed('make'), BUG_STALE_MS - 1), BUG_STALE_MS)).toBeNull()
    const squashed = squashBug(live, 'python3 once.py', 5)
    expect(dropStaleBug(squashed, BUG_STALE_MS)).toBe(squashed)
  })

  test('the squash burst shows briefly, then the bug is gone', async () => {
    const squashed = { command: 'x', checks: ['x'], spawnedAt: 0, squashedAt: 100 }
    expect(visibleBug(squashed, 100 + SQUASH_MS - 1)).toBe(squashed)
    expect(visibleBug(squashed, 100 + SQUASH_MS)).toBeNull()
  })
})

describe('quips', () => {
  test('quips fill in the detail and vary with the seed', async () => {
    expect(quipFor('hire', 'Auditor', 0, 5).text).toContain('Auditor')
    const lines = new Set([0, 1, 2].map(seed => quipFor('bug', '', seed, 0).text))
    expect(lines.size).toBeGreaterThan(1)
  })

  test('a quip shows for a few seconds', async () => {
    const quip = quipFor('pet', '', 0, 1000)
    expect(activeQuip(quip, 1000 + QUIP_MS - 1)).toBe(quip)
    expect(activeQuip(quip, 1000 + QUIP_MS)).toBeNull()
  })
})

describe('achievements', () => {
  test('facts unlock the matching badges, once', async () => {
    expect(newlyUnlocked([], { hasHired: true, crewSize: 3 }).map(a => a.id)).toEqual(['first-hire', 'full-crew'])
    expect(newlyUnlocked(['first-hire'], { hasHired: true }).map(a => a.id)).toEqual([])
    expect(newlyUnlocked([], { combo: 10, level: 5, editHour: 2 }).map(a => a.id)).toEqual(['combo-10', 'night-owl', 'level-5'])
    expect(newlyUnlocked([], { combo: 9, level: 4, editHour: 4 })).toEqual([])
    expect(newlyUnlocked([], { hasSquashed: true }).map(a => a.id)).toEqual(['bug-squasher'])
  })

  test('saved badges keep only known ids, once each', async () => {
    expect(parseUnlocked(['first-hire', 'first-hire', 'hacked', 7])).toEqual(['first-hire'])
    expect(parseUnlocked('nope')).toEqual([])
  })

  test('the list marks earned and locked badges', async () => {
    const list = achievementList(['level-5'])
    expect(list.split('\n')).toHaveLength(ACHIEVEMENTS.length + 1)
    expect(list).toContain(`Badges 1/${ACHIEVEMENTS.length}`)
    expect(list).toContain('[x] Veteran')
    expect(list).toContain('[ ] Night Owl')
  })
})

describe('copy', () => {
  test('quips stay calm: no exclamation marks, whatever the event or variant', async () => {
    const events = ['bug', 'squash', 'hire', 'level', 'achievement', 'pet', 'feed', 'wake', 'tests', 'shipped', 'mission'] as const
    for (const event of events) {
      for (let seed = 0; seed < 6; seed += 1) expect(quipFor(event, 'X', seed, 0).text).not.toContain('!')
    }
  })

  test('tutor quips have no exclamation marks', async () => {
    const events = ['tutor-start', 'tutor-right', 'tutor-wrong', 'tutor-done', 'tutor-perfect'] as const
    for (const event of events) {
      for (let seed = 0; seed < 6; seed += 1) {
        const text = quipFor(event, '3/5', seed, 0).text
        expect(text).not.toContain('!')
        expect(text).not.toContain('{}')
      }
    }
    expect(quipFor('tutor-done', '3/5', 0, 0).text).toBe('3/5 right. Nice work.')
    expect(quipFor('tutor-done', '3/5', 1, 0).text).toBe('Round done: 3/5.')
  })
})

describe('proof of a fix', () => {
  const isFix = (failedCommand: string, passed: string) => provesFixed(checksOf(failedCommand), passed)

  test('only a passing run of the same thing counts', async () => {
    expect(isFix('npm test', 'npm test')).toBe(true)
    expect(isFix('npm test', 'npm run test -- --verbose')).toBe(true)
    expect(isFix('cd api && CI=1 npx vitest run a.test.ts', 'vitest')).toBe(true)
    expect(isFix('python3 -m pytest -q', 'pytest')).toBe(true)
    expect(isFix('./gradlew build', '../gradlew build')).toBe(true)
    expect(isFix('npm test', 'ls')).toBe(false)
    expect(isFix('npm test', 'npm run lint')).toBe(false)
    expect(isFix('git push', 'git status')).toBe(false)
  })

  test('a line that failed at one of several checks needs them all to pass', async () => {
    expect(isFix('npm run lint && npm test', 'npm test')).toBe(false)
    expect(isFix('npm run lint && npm test', 'npm run lint && npm test')).toBe(true)
  })

  test('an exit code that hides the result proves nothing', async () => {
    for (const passed of ['npm test || true', 'npm test | tail -5', 'npm test; echo done', 'npm test &', 'echo "npm test"']) {
      expect(isFix('npm test', passed)).toBe(false)
    }
  })

  test('setup commands alone leave nothing to prove', async () => {
    expect(checksOf('cd missing')).toEqual([])
    expect(isFix('cd missing', 'cd missing')).toBe(false)
  })
})
