import { describe, expect, test } from 'claude-code/testing'

import { changedBetween, namesIn, maskSpoken, parseCommitted, projectPaths, stampOf } from '../hooks/turnFiles'

describe('what a message changed', () => {
  test('new, changed again, deleted and reverted files count; untouched ones do not', async () => {
    const before = { stamps: { 'old.ts': '5:1', 'again.ts': '5:1', 'reverted.ts': '5:1' } }
    const after = { stamps: { 'old.ts': '5:1', 'again.ts': '5:2', 'reverted.ts': '4:3', 'new.ts': '1:1', 'gone.ts': 'gone' } }
    expect(changedBetween(before, after, [])).toEqual(['again.ts', 'reverted.ts', 'new.ts', 'gone.ts'])
    expect(changedBetween(before, before, [])).toEqual([])
  })

  test('committing earlier work is no change to it, a file written and committed is', async () => {
    const state = { head: 'a', stamps: { 'old.ts': '5:1' } }
    expect(changedBetween(state, { ...state, head: 'b' }, ['old.ts', 'new.ts'])).toEqual(['new.ts'])
  })

  test('commits list each file once, odd names included', async () => {
    expect(parseCommitted('a b.ts\0\nsrc/é.ts\0a b.ts\0')).toEqual(['a b.ts', 'src/é.ts'])
    expect(parseCommitted('')).toEqual([])
  })

  test('a size and time tell a file apart; a deletion looks the same once committed', async () => {
    expect(stampOf({ size: 5, mtimeMs: 7 })).toBe('5:7')
    const state = { head: 'a', stamps: { 'deleted.ts': stampOf(undefined) } }
    expect(changedBetween(state, { ...state, head: 'b' }, ['deleted.ts'])).toEqual([])
  })

  test('a password in plain words is masked, ordinary words are not', async () => {
    for (const text of ['use password hunter2 now', 'the password is hunter', 'token: abc', 'API key = xyz']) expect(maskSpoken(text)).toContain('•••')
    expect(maskSpoken('the password is hunter')).toBe('the password is •••')
    for (const text of ['fix the token refresh', 'add a password field', 'pin the version']) expect(maskSpoken(text)).toBe(text)
  })

  test('one file under two spellings of the root is one; a file outside stays whole', async () => {
    expect(projectPaths(['/var/r', '/private/var/r'], ['/var/r/a.ts', '/private/var/r/a.ts', '/etc/b'])).toEqual(['a.ts', '/etc/b'])
  })

  test('names fit the line or are counted, without control characters', async () => {
    expect(namesIn(['src/a.ts', 'b.ts', 'c.ts'], 40)).toBe('a.ts, b.ts, c.ts')
    expect(namesIn(['src/a.ts', 'b.ts', 'c.ts'], 15)).toBe('a.ts and 2 more')
    expect(namesIn(['a-long-name.ts'], 5)).toBe('')
    expect(namesIn(['a\u001b[31m.ts'], 40)).not.toContain('\u001b')
  })
})
