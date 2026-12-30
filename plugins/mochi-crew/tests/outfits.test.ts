import { describe, expect, test } from 'claude-code/testing'

import { EMPTY_STATS, parseStats } from '../hooks/game'
import { MASCOT_USAGE, isOutfitName, parseMascotCommand } from '../hooks/outfits'

describe('/mascot arguments', () => {
  test('no arguments opens the pane', async () => {
    expect(parseMascotCommand('')).toEqual({ kind: 'open' })
    expect(parseMascotCommand('   ')).toEqual({ kind: 'open' })
  })

  test('outfits lists, outfit <name> switches, case-insensitively', async () => {
    expect(parseMascotCommand('outfits')).toEqual({ kind: 'list' })
    expect(parseMascotCommand('outfit Wizard')).toEqual({ kind: 'outfit', name: 'wizard' })
  })

  test('pet, feed and dance react', async () => {
    expect(parseMascotCommand('pet')).toEqual({ kind: 'react', reaction: 'pet' })
    expect(parseMascotCommand('FEED')).toEqual({ kind: 'react', reaction: 'feed' })
    expect(parseMascotCommand('dance')).toEqual({ kind: 'react', reaction: 'dance' })
  })

  test('sound on/off toggles', async () => {
    expect(parseMascotCommand('sound on')).toEqual({ kind: 'sound', isOn: true })
    expect(parseMascotCommand('sound off')).toEqual({ kind: 'sound', isOn: false })
  })

  test('files flips the file tree, or sets it with on/off', async () => {
    expect(parseMascotCommand('files')).toEqual({ kind: 'files' })
    expect(parseMascotCommand('files on')).toEqual({ kind: 'files', isOn: true })
    expect(parseMascotCommand('FILES off')).toEqual({ kind: 'files', isOn: false })
    expect(parseMascotCommand('files maybe').kind).toBe('error')
  })

  test('tab picks a HUD tab, and needs a known one', async () => {
    for (const tab of ['now', 'files', 'mochi'] as const) expect(parseMascotCommand(`tab ${tab}`)).toEqual({ kind: 'tab', tab })
    // Its old name still finds the tab that took it in.
    expect(parseMascotCommand('TAB Stats')).toEqual({ kind: 'tab', tab: 'now' })
    for (const args of ['tab', 'tab tutor', 'tab toString', 'tab now please']) {
      expect(parseMascotCommand(args)).toEqual({ kind: 'error', message: MASCOT_USAGE })
    }
  })

  test('scene steps on its own, or takes a known setting', async () => {
    expect(parseMascotCommand('scene')).toEqual({ kind: 'scene' })
    for (const setting of ['auto', 'small', 'off'] as const) expect(parseMascotCommand(`scene ${setting}`)).toEqual({ kind: 'scene', setting })
    expect(parseMascotCommand('SCENE Off')).toEqual({ kind: 'scene', setting: 'off' })
    for (const args of ['scene big', 'scene on', 'scene off now']) {
      expect(parseMascotCommand(args)).toEqual({ kind: 'error', message: MASCOT_USAGE })
    }
  })

  test('unknown requests answer with help, never throw', async () => {
    expect(parseMascotCommand('outfit tuxedo')).toEqual({
      kind: 'error',
      message: expect.stringContaining('unknown outfit "tuxedo"'),
    })
    expect(parseMascotCommand('jump')).toEqual({ kind: 'error', message: MASCOT_USAGE })
    expect(parseMascotCommand('pet twice')).toEqual({ kind: 'error', message: MASCOT_USAGE })
    expect(parseMascotCommand('sound loud')).toEqual({ kind: 'error', message: MASCOT_USAGE })
    expect(parseMascotCommand('outfit wizard now')).toEqual({ kind: 'error', message: MASCOT_USAGE })
  })

  test('parses tutor actions and rejects unknown ones', async () => {
    expect(parseMascotCommand('tutor')).toEqual({ kind: 'tutor', action: 'open' })
    for (const action of ['start', 'digest', 'review', 'cards', 'stop', 'reset'] as const) {
      expect(parseMascotCommand(`tutor ${action}`)).toEqual({ kind: 'tutor', action })
    }
    expect(parseMascotCommand('TUTOR Start')).toEqual({ kind: 'tutor', action: 'start' })
    expect(parseMascotCommand('tutor quiz')).toEqual({
      kind: 'error',
      message: 'unknown tutor action "quiz"; try: start, digest, review, cards, stop, reset',
    })
    expect(parseMascotCommand('tutor open')).toEqual({ kind: 'tutor', action: 'open' })
    expect(parseMascotCommand('tutor  ')).toEqual({ kind: 'tutor', action: 'open' })
    expect(parseMascotCommand('tutor start now')).toEqual({ kind: 'error', message: MASCOT_USAGE })
    expect(MASCOT_USAGE).toContain('tutor [start|digest|review|cards|stop|reset]')
  })

  test('isOutfitName rejects non-outfits, including prototype keys', async () => {
    expect(isOutfitName('crown')).toBe(true)
    expect(isOutfitName('toString')).toBe(false)
    expect(isOutfitName(42)).toBe(false)
  })
})

describe('saved stats', () => {
  test('valid saved stats load as-is', async () => {
    expect(parseStats({ xp: 120, edits: 9, combo: 2 })).toEqual({ xp: 120, edits: 9, combo: 2 })
  })

  test('malformed saved stats start fresh', async () => {
    for (const saved of [undefined, null, 'x', { xp: -1, edits: 0, combo: 0 }, { xp: 1.5, edits: 0, combo: 0 }, { xp: 1 }]) {
      expect(parseStats(saved)).toEqual(EMPTY_STATS)
    }
  })
})
