import { describe, expect, test } from 'claude-code/testing'

import type { NetCall } from '../hooks/netLog'
import { EMPTY_LOG, addCalls, changeCall, netText } from '../hooks/netLog'
import { parseCommand, targetOf } from '../hooks/netParse'
import { detailLines, netListRows } from '../hooks/netView'

// Dummy, non-functional credentials only.
const SECRET = 'dummyHunter22Value'

/** Everything the tab can draw of a call read from `command`: its row and its open view. */
const screens = (command: string, response = '', isRaw = false): string => {
  const [request] = parseCommand(command).requests
  if (request === undefined) throw new Error(`no request read in: ${command}`)
  const { place, where, path } = targetOf(request.url)
  const added = addCalls(EMPTY_LOG, [{
    kind: 'http', method: request.method, place, where, name: path, url: request.url, startedAt: 0, requestHeaders: request.headers,
    requestBody: request.body === null ? null : netText(request.body), command: netText(command),
  }])
  const log = changeCall(added.log, added.ids[0] ?? 0, { endedAt: 5, outcome: 'done', responseBody: netText(response), responseHeaders: ['location: https://h.io/cb?code=' + SECRET] })
  const call = log.calls[0] as NetCall
  return [...netListRows(log, 'all', null, isRaw, 200, 20, 10), ...detailLines(call, isRaw, 100_000, 10)].map(row => row.cells.map(cell => cell.text).join('')).join('\n')
}

const COMMANDS: readonly string[] = [
  `curl -u "admin:${SECRET}" https://h.io/a`, `curl -u 'admin:${SECRET}' https://h.io/a`, `curl -uadmin:${SECRET} https://h.io/a`, `curl -su admin:${SECRET} https://h.io/a`,
  `curl --proxy-user "admin:${SECRET}" https://h.io/a`, `curl -H "X-Vault-Token: ${SECRET}" https://h.io/a`, `curl -H 'PRIVATE-TOKEN: ${SECRET}' https://h.io/a`,
  `curl -H "apikey: ${SECRET}" https://h.io/a`, `curl -H "Ocp-Apim-Subscription-Key: ${SECRET}" https://h.io/a`, `curl -b "sid=${SECRET}" https://h.io/a`,
  `curl --oauth2-bearer ${SECRET} https://h.io/a`, `TOKEN=${SECRET}; curl -H "X-Foo: $TOKEN" https://h.io/$TOKEN`, `curl bob:${SECRET}@h.io/a`, `curl https://${SECRET}@h.io/a`,
  `curl https://bob:a/${SECRET}@h.io/a`, `http -a bob:${SECRET} GET h.io/a`, `curl -d x https://hooks.slack.com/services/T0/B0/${SECRET}`,
  `curl https://api.telegram.org/bot12345:${SECRET}/getMe`, `curl 'https://h.io/a?sig=${SECRET}'`, `curl 'https://h.io/a?X-Amz-Signature=${SECRET}'`,
  `curl https://h.io/a -H "x-api-key: ${SECRET}" && curl https://h.io/b -H "X-Auth-Key: ${SECRET}"`,
]

const BODIES: readonly string[] = [
  `{"access_token":"${SECRET.repeat(200)}"}`, `{"password":"${SECRET}`, JSON.stringify({ text: JSON.stringify({ password: SECRET }) }), JSON.stringify({ a: JSON.stringify({ b: JSON.stringify({ token: SECRET }) }) }),
  `{"password":"ab\\"${SECRET}"}`, `{"password":{"value":"${SECRET}"}}`, `{"tokens":["${SECRET}"]}`, `{"tokens":[["x","${SECRET}"`, `{"sessionId":"${SECRET}"}`,
  `password: two ${SECRET}`, `pass\u200bword=${SECRET}`,
]

describe('what the net tab shows while secrets are masked', () => {
  for (const command of COMMANDS) {
    test(`hides the secret of: ${command.replaceAll(SECRET, 'S')}`, async () => {
      expect(screens(command)).not.toContain(SECRET)
      expect(screens(command, '', true)).toContain(SECRET)
    })
  }

  for (const [index, body] of BODIES.entries()) {
    test(`hides the secret of body ${index + 1}: ${body.replaceAll(SECRET, 'S').slice(0, 60)}`, async () => {
      expect(screens('curl https://h.io/a', body)).not.toContain(SECRET)
    })
  }

  test('ordinary data stays readable', async () => {
    const shown = screens('curl http://localhost:3000/@vite/client?page=2', '{"usage":{"input_tokens":12,"tokens":{"in":5}},"name":"Ada","sort":"by-name","items":["one","two"]}')
    for (const part of ['local :3000', '/@vite/client?page=2', '"input_tokens": 12', '"in": 5', '"Ada"', '"by-name"', '"one"']) expect(shown).toContain(part)
  })

  test('control characters in a method or host never reach the screen', async () => {
    const shown = screens("curl -X '\u001b[2J' 'http://\u001b]52;c;cGF5\u0007x/a'", '', true)
    expect(shown).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/)
  })

  test('a full 64 KB body is masked fast', async () => {
    for (const unit of ['key_', '"token":', '"a":"b",', '\\"', '{"token":[', 'a:b@', ' -u a:b', '\\']) {
      const started = Date.now()
      screens('curl https://h.io/a', unit.repeat(Math.ceil(65_536 / unit.length)))
      expect(Date.now() - started).toBeLessThan(1000)
    }
  })
})
