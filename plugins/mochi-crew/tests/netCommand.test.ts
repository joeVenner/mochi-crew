import { describe, expect, test } from 'claude-code/testing'

import type { NetCall } from '../hooks/netLog'
import { EMPTY_LOG, addCalls, netText } from '../hooks/netLog'
import { printsSecret } from '../hooks/netMask'
import { detailLines, netListRows } from '../hooks/netView'

const SECRET = 'dummyPass77'
const callOf = (command: string, output = ''): NetCall =>
  addCalls(EMPTY_LOG, [{ kind: 'command', method: 'cmd', place: 'unknown', where: 'shell', name: '', url: '', startedAt: 0, command: netText(command), responseBody: netText(output) }]).log.calls[0] as NetCall
const rowOf = (command: string): string => netListRows({ ...EMPTY_LOG, calls: [callOf(command)] }, 'all', null, false, 200, 5, 1)[1]?.cells.map(cell => cell.text).join('') ?? ''

describe('a shell command in the net tab', () => {
  test('output that is a credential is hidden', async () => {
    for (const command of [
      'cat .env', 'cat .env && git push', 'env; curl https://example.com', 'ssh host "cat .env"', 'env 2>/dev/null', 'env | sort', 'printenv HOME', 'docker exec web env', 'cat /proc/1/environ', 'ps eww', 'pbpaste',
      'aws configure get aws_secret_access_key', 'echo $STRIPE_SK', 'echo "$API_KEY"', 'git config --get user.password', 'npm config get //registry.npmjs.org/:_authToken', 'terraform output -raw db_password',
      'docker inspect web', 'docker compose config', 'git show HEAD:.env', 'xargs < .env', 'grep KEY .env', 'cat ~/.ssh/id_rsa', 'gh auth token', `python -c "print(open('.env').read())"`,
    ]) expect([command, printsSecret(callOf(command))]).toEqual([command, true])
  })

  test('ordinary output is not', async () => {
    for (const command of [
      'grep -rn "secret" src', 'rg credentials docs/', 'cat src/secretManager.ts', 'cat package-lock.json', 'cat Cargo.lock', 'cat .env.example', `grep -n '.env' README.md`, 'ls ".env"', `git commit -m "ignore '.env' files"`,
      'echo "$PWD"', 'ssh-keygen -lf k.pub', 'set -e; npm test', 'env FOO=1 node a.js', 'source .env && node a.js', 'git log -10', 'curl -H "x-api-key: $(cat ~/.ssh/token)" https://example.com',
    ]) expect([command, printsSecret(callOf(command))]).toEqual([command, false])
  })

  test('a password in the command shows neither in its row nor opened', async () => {
    for (const command of [
      `echo "${SECRET}" > secret.txt`, `echo "API=${SECRET}" >> .env`, `echo "${SECRET}" | pbcopy`, `echo "bob:${SECRET}" | chpasswd`, `zip -P ${SECRET} a.zip f`, `7z a -p${SECRET} a.7z f`, `openssl enc -k ${SECRET}`,
      `htpasswd -b .htpasswd me ${SECRET}`, `security add-generic-password -a me -s x -w ${SECRET}`, `keytool -storepass ${SECRET}`, `ssh-keygen -N ${SECRET}`, `git config --global user.password ${SECRET}`,
      `mysql -u root \\\n  -p${SECRET} db`, `sshpass \\\n -p ${SECRET} ssh h`,
    ]) {
      const drawn = rowOf(command) + JSON.stringify(detailLines(callOf(command), false, 200, 1))
      expect([command, drawn.includes(SECRET)]).toEqual([command, false])
    }
  })

  test('opened, what ran comes before a long output, for a request read from a command too', async () => {
    const output = Array.from({ length: 80 }, (_, line) => `ref ${line}`).join('\n')
    const plain = callOf('git remote -v; git ls-remote origin', output)
    for (const call of [plain, { ...plain, kind: 'http' as const, method: 'GIT', where: 'origin', url: 'origin/ls-remote' }]) {
      const lines = detailLines(call, false, 80, 1).map(({ cells }) => cells.map(({ text }) => text).join(''))
      const at = lines.indexOf('git remote -v; git ls-remote origin')
      expect(at).toBeGreaterThan(0)
      expect(at).toBeLessThan(lines.indexOf('ref 0'))
    }
  })

  test('its row starts at what it does, on one line', async () => {
    expect(rowOf('cd /Users/me/a/long/path; git log -10\ngit status')).toContain('shell  ')
    expect(rowOf('cd /Users/me/a/long/path; git log -10\ngit status')).toContain('git log -10 git status')
    expect(rowOf('cd "/a b" && npm test')).not.toContain('/a b')
    expect(rowOf('cd /only/this')).toContain('cd /only/this')
  })

  test('long and odd commands are judged in no time', async () => {
    const started = Date.now()
    for (const piece of ['\n', 'cat ', 'echo $', 'config get ', 'config - ', '$(', '`', 'ps e', 'echo a > ', 'open("', 'exec a ', '\\\n']) printsSecret(callOf(piece.repeat(Math.floor(65_536 / piece.length))))
    expect(Date.now() - started).toBeLessThan(1_500)
  })
})
