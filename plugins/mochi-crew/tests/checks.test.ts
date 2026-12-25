import { describe, expect, test } from 'claude-code/testing'

import { isLookOnly } from '../hooks/checks'

const verdicts = (commands: readonly string[]): Readonly<Record<string, boolean>> =>
  Object.fromEntries(commands.map(command => [command, isLookOnly(command)]))
const all = (commands: readonly string[], verdict: boolean): Readonly<Record<string, boolean>> =>
  Object.fromEntries(commands.map(command => [command, verdict]))

describe('isLookOnly', () => {
  test('plain reads, pipes, chains, cd, env and harmless redirects', async () => {
    const commands = [
      '', 'ls -la', 'cat a.ts', 'git status', 'git log --oneline | head -5', 'cd src && rg foo', 'FOO=1 grep x y',
      'find . -name "*.ts"', 'ls 2>/dev/null', 'rg x > /dev/null 2>&1', 'cat a &>/dev/null', 'git diff; git show HEAD',
    ]
    expect(verdicts(commands)).toEqual(all(commands, true))
  })

  test('says no to redirects, find actions, substitution and any command that changes things', async () => {
    const commands = [
      'cat a > b', 'ls >> log', 'echo x', 'ls 2> errors.txt', 'ls >/dev/null > out',
      'find . -delete', 'find . -exec rm {} +', 'find . -execdir rm {} ;', 'find . -fprint out',
      'cat $(rm x)', 'ls `rm x`', 'cat <(rm x)',
      'git status && git commit -m x', 'ls; rm x', 'ls || rm x', 'cat a | tee b', 'ls\nrm x',
      'git push', 'npm test', 'lsof', 'cdk deploy',
    ]
    expect(verdicts(commands)).toEqual(all(commands, false))
  })

  test('says no to a second command behind a single &', async () => {
    const commands = ['ls & rm -rf build', 'git status & git commit -m x']
    expect(verdicts(commands)).toEqual(all(commands, false))
  })

  test('says no to looking commands told to write a file or run a program', async () => {
    const commands = ['git diff --output=patch.txt', 'tree -o listing.txt', 'rg --pre ./run.sh foo']
    expect(verdicts(commands)).toEqual(all(commands, false))
  })
})
