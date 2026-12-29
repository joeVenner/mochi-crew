import { describe, expect, test } from 'claude-code/testing'

import { checksOf, isLookOnly, isWorthTracking, provesFixed } from '../hooks/checks'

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
      'git push', 'npm test', 'lsof', 'cdk deploy', 'tree-sitter generate', 'fd .tmp -x rm', 'fd -HX rm', 'fd a --exec rm',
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

describe('what a failed line leaves to prove', () => {
  const isFix = (failed: string, passed: string): boolean => provesFixed(checksOf(failed), passed)

  test('running the same line again, and passing, always counts', async () => {
    const lines = [
      'npm test; npm run lint', 'npm run build && npm test | tail -5', 'curl -f "http://localhost:3000/api?a=1&b=2"', 'npm test &> out.log',
      'npm test 2>&1', '(cd web && npm test)', 'for f in a b; do node $f; done', 'python3 - <<EOF\nprint(1)\nEOF', './deploy.sh staging',
    ]
    expect(lines.filter(line => !isFix(line, line))).toEqual([])
  })

  test('output redirects do not change what ran', async () => {
    expect(isFix('npm test', 'npm test &> out.log')).toBe(true)
    expect(isFix('./deploy.sh staging', './deploy.sh staging > log.txt 2>&1')).toBe(true)
  })

  test('a filter that found nothing, a search or a question to a tool leaves nothing', async () => {
    for (const line of ['npx tsc --noEmit | grep error', 'rg foo', 'cd src && ls missing', 'tsc --version', 'test -f a']) {
      expect(checksOf(line)).toEqual([])
    }
    expect(checksOf('npm run build && npm test | tail -5')).toEqual(['npm build'])
  })

  test('a different action, target or script is not a fix', async () => {
    const pairs = [
      ['gh pr create', 'gh pr view'], ['docker compose up', 'docker compose ps'], ['claude plugin test .', 'claude plugin validate .'],
      ['git -C repo push', 'git -C repo status'], ['npm --prefix web test', 'npm --prefix web run lint'],
      ['npm --prefix web test', 'npm --prefix api test'], ['yarn workspace web test', 'yarn workspace web lint'],
      ['pytest tests/a.py', 'pytest tests/b.py'], ['npm install foo', 'npm install bar'], ['cd a && npm test', 'cd b && npm test'],
      ['npm test --workspace=web', 'npm test --workspace=api'], ['npm test', 'npm test a.test.ts'],
      ['pytest', 'pytest -q a.py'], ['pytest -k one', 'pytest -k two'], ['ruff check', 'ruff format'], ['cd /a && npm test', 'cd /b && npm test'],
      ['npm run build@web', 'npm run build'],
      ['go test -run TestA', 'go test -run TestB'], ['go test ./...', 'go test -run TestB'], ['go test ./...', 'go test .'],
      ['npm install -D foo', 'npm install -D bar'], ['eslint .', 'eslint --fix src'], ['jest', 'jest -t 404'],
      ['gh pr checks 12', 'gh pr checks 13'], ['git merge x', 'git merge y'], ['kubectl get pods -n a', 'kubectl get pods -n b'],
      ['kubectl get pods -n=a', 'kubectl get pods -n=b'], ['eslint .', 'eslint --color src/a.ts'], ['make', 'make -j deploy'],
      ['cd ../api && npm test', 'cd ../web && npm test'], ['cd ~/a && npm test', 'cd ~/b && npm test'], ['cd /repo/web && npm test', 'cd api && npm test'], ['npm run test@unit', 'npm test'], ['git push', 'git push --help 2>&1'],
      ['curl -f http://a.test', 'curl -f http://b.test'], ['python3 a.py', 'python3 b.py'], ['node -e "x()"', 'node -e "y()"'],
      ['for f in a; do node $f; done', 'for f in b; do node $f; done'], ['python3 - <<EOF\nx\nEOF', 'python3 - <<EOF\ny\nEOF'],
    ] as const
    expect(pairs.filter(([failed, passed]) => isFix(failed, passed))).toEqual([])
  })

  test('the same target, everything, or a reworded message is a fix', async () => {
    const pairs = [
      ['pytest tests/a.py', 'pytest tests/a.py -q'], ['pytest tests/a.py', 'pytest'], ['vitest', 'npx vitest run'],
      ['cd web && npm test', 'npm test'], ['git commit -am "one"', 'git commit -am "two"'],
      ['gh pr create -t a -b b', 'gh pr create -t c -b d'], ['git push', 'git push -u origin feature/x'], ['eslint src/a.ts', 'eslint .'],
      ['ruff check a.py', 'ruff check'], ['tsc', 'tsc -p .'], ['go test ./a', 'go test ./...'], ['pytest', 'pytest -n 4'],
      ['npm test', 'npm test -- --reporter verbose'], ['npm test', 'npm test # again'],
      ["# don't use the cache\nnpm test", 'npm test'], ['npm test', "npm test\n# that's all"], ['jest', 'jest -j 4 --tb=short'], ['pytest', 'pytest -n=auto --color=always'], ['eslint .', 'eslint --color .'], ['cd web && npm test', 'cd "./web/" && npm test'],
      ['cd web && npm test', 'cd /repo/web && npm test'], ['npm run build@web', 'npm run build@web'],
      ['npm test', 'npm test\n'], ['npm test;', 'npm test'], ['npm test', '\nnpm run lint\nnpm test\n\n'],
    ] as const
    expect(pairs.filter(([failed, passed]) => !isFix(failed, passed))).toEqual([])
    expect(isFix('npm test', 'npm test &\n')).toBe(false)
  })

  test('a host given with -h is not a call for help', async () => {
    for (const line of ['psql -h db -f m.sql', 'redis-cli -h db ping', 'helm install x --version 1.2']) expect(checksOf(line)).toHaveLength(1)
    for (const line of ['docker run --help', 'psql --version', 'docker --version 2>/dev/null', 'git push --dry-run origin']) expect(checksOf(line)).toEqual([])
  })

  test('asking for a version, help or a list does not prove a run', async () => {
    expect(isFix('pytest -q', 'pytest --version')).toBe(false)
    expect(isFix('pytest -q', 'pytest --collect-only')).toBe(false)
    expect(isFix('tsc', 'tsc --help')).toBe(false)
  })

  test('a very long command is read without stalling', async () => {
    const started = Date.now()
    for (const filler of ['\n', ' ', ')', '"', '>', ' & y', 'fd -a ']) {
      const line = `x${filler.repeat(20_000)}y`
      checksOf(line)
      isLookOnly(line)
    }
    // Quadratic work took over 2 s on the first of these alone.
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  test('the text of an unknown command is not kept', async () => {
    expect(checksOf('curl -H "Authorization: Bearer sk-test-123456789" http://a.test').join()).not.toContain('sk-test')
    expect(checksOf('make API_TOKEN=sk-test-123456789 deploy').join()).toMatch(/^make deploy~\w+$/)
  })
})

describe('which failures are followed', () => {
  test('a script written into the command is not; a command that can be run again is', async () => {
    for (const oneOff of ['cat > a.ts <<EOF\nx\nEOF\nnode a.ts', 'for f in *; do node $f; done', 'if true; then node a.ts; fi', 'echo hi']) {
      expect(isWorthTracking(checksOf(oneOff))).toBe(false)
    }
    for (const again of ['npm test', 'cd app && npx tsc -p .', 'python3 once.py']) expect(isWorthTracking(checksOf(again))).toBe(true)
  })
})
