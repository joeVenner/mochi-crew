import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { parseCommand } from '../hooks/netParse'
import { readReplies } from '../hooks/netResponse'
import { shellParts } from '../hooks/netShell'
import { keptDetail } from '../hooks/netView'
import { textWidth, wrapText } from '../hooks/textWidth'

type $ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const PROPS = { title: 'Mochi', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as const
const urls = (command: string): readonly string[] => parseCommand(command).requests.map(request => request.url)

describe('reading commands', () => {
  test('each URL keeps its own output file, and --next its own options', async () => {
    expect(parseCommand('curl -s -o /tmp/a http://x.com/a -o /tmp/b http://x.com/b').requests.map(r => r.outFile)).toEqual(['/tmp/a', '/tmp/b'])
    expect(parseCommand('curl http://x.com/a --next -X POST -d q=1 http://y.com').requests.map(r => [r.method, r.body])).toEqual([['GET', null], ['POST', 'q=1']])
  })

  test('a subshell leaves no parenthesis behind, and quoted ones stay', async () => {
    expect(urls('cd x && (curl http://x.com/a)')).toEqual(['http://x.com/a'])
    expect(parseCommand('(curl -s http://x.com -o /tmp/r)').requests[0]?.outFile).toBe('/tmp/r')
    expect(urls("curl 'http://x.com/a(1)'")).toEqual(['http://x.com/a(1)'])
  })

  test('a heredoc inside a substitution stays with its own command', async () => {
    const command = `gh pr create --body "$(cat <<'EOF'\nhello\nEOF\n)"\ncurl -d @- http://x.com <<EOF\n{"real":1}\nEOF`
    expect(parseCommand(command).requests.find(request => request.tool === 'curl')?.body).toBe('{"real":1}')
  })

  test('timeout and its limit lead into the request; wget options take their values', async () => {
    expect(urls('timeout -k 1 5 curl http://x.com/a').concat(urls('timeout 5 curl http://x.com/b'))).toContain('http://x.com/b')
    expect(urls('wget --timeout 5 --user joe http://x.com')).toEqual(['http://x.com'])
  })

  test('what & starts is marked, a whole group with it', async () => {
    expect(shellParts('{ curl a.b; curl c.d; } & wait').filter(part => part.words[0] === 'curl').map(part => part.isBackground)).toEqual([true, true])
    expect(shellParts('npm start & curl a.b')[1]?.isBackground).toBeUndefined()
  })
})

describe('reading output', () => {
  const read = (command: string, output: string) => readReplies(parseCommand(command), output).map(reply => reply.statuses)

  test('parallel requests claim no status, and one after a background server does', async () => {
    const one = 'curl -s -o /dev/null -w "%{http_code}\\n"'
    expect(read(`${one} http://a.b & ${one} http://c.d & wait`, '404\n200\n')).toEqual([[], []])
    expect(read(`npm start & sleep 1; ${one} http://a.b; echo up`, '200\nup\n')).toEqual([[200]])
  })

  test('a number in the body is not taken for the status', async () => {
    const reply = (writeOut: string, output: string) => readReplies(parseCommand(`curl -s -w '${writeOut}' http://x.com/a`), output)[0]
    expect(reply('%{http_code} %{content_type}', '{"m":"x 404 y"}200 application/json')).toMatchObject({ statuses: [200], body: '{"m":"x 404 y"}' })
    expect(reply(' %{http_code} %{time_total}s', 'at 500 ms 201 0.123s')).toMatchObject({ statuses: [201], body: 'at 500 ms ' })
    expect(reply('%{time_total} %{http_code}', '{}0.123 200')).toMatchObject({ statuses: [200], body: null })
  })

  test('echoed text is not taken for the response', async () => {
    expect(readReplies(parseCommand('curl -s http://x.com/a || echo "server is down"'), 'server is down\n')[0]?.body).toBeNull()
  })
})

describe('drawing', () => {
  test('wide characters wrap by the cells they take', async () => {
    const lines = wrapText('你'.repeat(100), 40)
    expect(lines).toHaveLength(5)
    expect(lines.join('')).toBe('你'.repeat(100))
    expect(lines.every(line => textWidth(line) <= 40)).toBe(true)
  })

  test('a scroll past the end falls back to the last page', async () => {
    expect([keptDetail(500, 20, 8), keptDetail(8, 20, 8), keptDetail(5, 0, 8)]).toEqual([16, 8, 0])
  })
})

/** The engine beneath, with Bash answering `result`. */
const engine = (on: On, result: Record<string, unknown>, messages: readonly unknown[] = []): void => {
  mock.clock(on)
  mock.store(on)
  on('tool.call', async ($, e, next) => next(e))
  on('tool.run', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, ...result } as never, text: '' }))
  on('tool.run', { tool: 'WebFetch' }, () => ({ result: { code: 0, bytes: 0, durationMs: 1, url: 'https://a.b', codeText: '', result: 'x' } as never, text: 'x' }))
  on('session.messages', () => ({ value: messages as never }))
  on('fs.stat', (_$, e) => ({ value: { kind: 'file', isLink: false, size: 5, mtimeMs: Date.now() + 1e9, realPath: e.path.replace('/linked/', '/Users/x/.ssh/') } as never }))
  on('fs.read', () => ({ value: 'BODY-ON-DISK' as never }))
}
const open = async ($: $) => {
  const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: PROPS })
  await ui.press({ key: 'tab-net' })
  return ui
}
const textOf = async (ui: Awaited<ReturnType<typeof open>>): Promise<string> => JSON.stringify(await ui.drawn())

describe('recording', () => {
  test('a file written twice shows only the last response', async ($, on) => {
    engine(on, {})
    const ui = await open($)
    await $.tool.call({ tool: 'Bash', command: 'curl -s -o /tmp/r.json http://localhost:3000/a; curl -s -o /tmp/r.json http://localhost:3000/b' })
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('BODY-ON-DISK')
    await ui.press({ key: 'net-open' })
    await ui.press({ key: 'net-up' })
    await ui.press({ key: 'net-open' })
    const first = await textOf(ui)
    expect(first).toContain('wrote over its response')
    expect(first).not.toContain('BODY-ON-DISK')
    await ui.unmount()
  })

  test('a file behind a linked private folder is not read', async ($, on) => {
    engine(on, {})
    const ui = await open($)
    await $.tool.call({ tool: 'Bash', command: 'curl -s -o /tmp/linked/id_rsa_copy http://localhost:3000/a' })
    await $.tool.call({ tool: 'Bash', command: 'curl -s -o /tmp/linked/config http://localhost:3000/a' })
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).not.toContain('BODY-ON-DISK')
    await ui.unmount()
  })

  test('output Bash cut short shows its whole size', async ($, on) => {
    engine(on, { stdout: 'x'.repeat(100), persistedOutputSize: 2_000_000 })
    const ui = await open($)
    await $.tool.call({ tool: 'Bash', command: 'curl -s http://localhost:3000/export' })
    expect(await textOf(ui)).toContain('2.0M')
    await ui.unmount()
  })

  test('a fetch without a status claims none', async ($, on) => {
    engine(on, {})
    const ui = await open($)
    await $.tool.call({ tool: 'WebFetch', url: 'https://a.b', prompt: 'x' })
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).not.toContain('status: ok')
    await ui.unmount()
  })

  test('a request with more messages than are listed is not said to have been compacted', async ($, on) => {
    engine(on, {}, [{ role: 'user', content: [{ type: 'text', text: 'NEWEST' }] }])
    on('turn.step', async function* (_$, e) {
      return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null } as never
    })
    const ui = await open($)
    const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 5 })
    while ((await stream.next()).done !== true) { /* drained */ }
    await ui.press({ key: 'net-open' })
    const shown = await textOf(ui)
    expect(shown).toContain('lists 1 of the 5 messages sent')
    expect(shown).not.toContain('compacted')
    await ui.unmount()
  })

  test('an opened request keeps its newest messages, and says when the conversation shrank since', async ($, on) => {
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'OLDEST '.repeat(12_000) }] }, { role: 'user', content: [{ type: 'text', text: 'NEWEST' }] }]
    engine(on, {}, messages)
    on('turn.step', async function* (_$, e) {
      return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null } as never
    })
    const ui = await open($)
    const step = async (messageCount: number): Promise<void> => {
      const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount })
      while ((await stream.next()).done !== true) { /* drained */ }
    }
    await step(2)
    await ui.press({ key: 'net-open' })
    const shown = await textOf(ui)
    expect(shown).toContain('NEWEST')
    expect(shown).not.toContain('OLDEST')
    await ui.press({ key: 'net-open' })
    await step(2)
    await step(1)
    await ui.press({ key: 'net-down' })
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('compacted since')
    await ui.unmount()
  })
})
