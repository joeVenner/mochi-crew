import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type $ = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const props = (bodyRows = 60, bodyColumns = 80) => ({ title: 'Mochi', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} } as const)
const DUMMY_KEY = 'sk-test-1234567890abcdefghijklmnop'
const USAGE = { model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 }

/** The engine beneath: Bash answers `stdout`, and the store remembers. */
const engine = (on: On, stdout: string) => {
  mock.clock(on)
  mock.store(on)
  const ran: string[] = []
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => next(e))
  on('tool.run', { tool: 'Bash' }, ($, e) => {
    ran.push(e.command)
    return { result: { stdout, stderr: '', interrupted: false } as never, text: stdout }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('session.messages', () => ({ value: [{ role: 'user', content: [{ type: 'text', text: 'fix the bug' }] }] as never }))
  return ran
}

const mountPane = ($: $, over = props()) => $.ui.mount({ plugin: 'mochi-crew', surface: 'terminal', ...PANE, props: over })
type Ui = Awaited<ReturnType<typeof mountPane>>
const textOf = async (ui: Ui): Promise<string> => JSON.stringify(await ui.drawn())

/** A file system holding one freshly written file at every path; returns what was read. */
const disk = (on: On, content: string): readonly string[] => {
  const reads: string[] = []
  on('fs.stat', ($, e) => ({ value: { kind: 'file', size: content.length, mtimeMs: Number.MAX_SAFE_INTEGER, isLink: false, realPath: e.path } as never }))
  on('fs.read', ($, e) => {
    reads.push(e.path)
    return { value: content as never }
  })
  return reads
}

const openTab = async ($: $): Promise<Ui> => {
  const ui = await mountPane($)
  await ui.press({ key: 'tab-net' })
  return ui
}

describe('the net tab', () => {
  test('a local curl shows its host, path and status, and opens to the whole exchange', async ($, on) => {
    const command = `curl -s -XPOST http://localhost:8100/v1/call -H 'x-api-key: ${DUMMY_KEY}' -d '{"q":1}' -w '\\n%{http_code}'`
    const ran = engine(on, '{"ok":true}\n404')
    const ui = await mountPane($)
    await ui.press({ key: 'tab-net' })
    await $.tool.call({ tool: 'Bash', command })
    expect(ran).toEqual([command])
    const list = await textOf(ui)
    for (const part of ['404', 'POST', 'local :8100', '/v1/call', '1 failed']) expect(list).toContain(part)
    await ui.press({ key: 'net-open' })
    const open = await textOf(ui)
    expect(open).toContain('response')
    expect(open).not.toContain(DUMMY_KEY)
    await ui.press({ key: 'net-raw' })
    expect(await textOf(ui)).toContain(DUMMY_KEY)
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('all 1')
    await ui.unmount()
  })

  test('a command that calls nothing is listed too, and opens to what ran and what it printed', async ($, on) => {
    const command = 'git log -10 --format=%h;\ngit status -sb | head -5; git rev-list --count main..HEAD'
    const ran = engine(on, 'ddd2e9d judge a change')
    const ui = await openTab($)
    await $.tool.call({ tool: 'Bash', command })
    expect(ran).toEqual([command])
    const list = await textOf(ui)
    for (const part of ['all 1', 'cmd', 'shell', 'git log -10', 'ok']) expect(list).toContain(part)
    await ui.press({ key: 'net-open' })
    const open = await textOf(ui)
    for (const part of ['what ran', 'git rev-list --count main..HEAD', 'output', 'ddd2e9d judge a change']) expect(open).toContain(part)
    await ui.unmount()
  })

  test('output that is a credential stays hidden, and a password never shows in a row', async ($, on) => {
    engine(on, 'plain-looking-value')
    const ui = await openTab($)
    for (const command of ['cat .env', 'gh auth token', 'printenv', 'docker exec web env', `python -c "print(open('.env').read())"`, 'echo $MY_TOKEN', 'head -3 ~/.aws/credentials']) {
      await $.tool.call({ tool: 'Bash', command })
      await ui.press({ key: 'net-open' })
      const open = await textOf(ui)
      expect([command, open.includes('This command prints a secret'), open.includes('plain-looking-value')]).toEqual([command, true, false])
      await ui.press({ key: 'net-open' })
      // Past the newest the list follows again, so the next command is the one opened.
      await ui.press({ key: 'net-down' })
    }
    await $.tool.call({ tool: 'Bash', command: 'vault login dummyPass77' })
    expect(await textOf(ui)).not.toContain('dummyPass77')
    await $.tool.call({ tool: 'Bash', command: 'cat dist/index.js README.md' })
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('plain-looking-value')
    await ui.unmount()
  })

  test('a merge on Azure DevOps and a push are listed, and the commands run as they were', async ($, on) => {
    const ran = engine(on, 'completed')
    const ui = await mountPane($, props(60, 88))
    await ui.press({ key: 'tab-net' })
    const commands = ['az repos pr update --org https://dev.azure.com/example --id 34107 --status completed --query status -o tsv', 'git push -u origin feature/x']
    for (const command of commands) await $.tool.call({ tool: 'Bash', command })
    expect(ran).toEqual(commands)
    const list = await textOf(ui)
    for (const part of ['AZ', 'dev.azure.com', 'pr 34107 → completed', 'GIT', 'origin', 'push feature/x', 'all 2']) expect(list).toContain(part)
    await ui.unmount()
  })

  test('a push left in the background is not said to have worked', async ($, on) => {
    engine(on, '')
    const ui = await openTab($)
    await $.tool.call({ tool: 'Bash', command: 'git push origin main &' })
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('status: not shown by the command')
    await ui.unmount()
  })

  test('a model request passes through whole and is listed with its tokens', async ($, on) => {
    engine(on, '')
    on('turn.step', async function* ($, e) {
      yield { kind: 'text', index: 0, text: 'Hello' } as const
      return { turnId: e.turnId, index: e.index, answer: 'Hello', toolUses: [], stopReason: 'end_turn', usage: USAGE } as const
    })
    const ui = await mountPane($)
    await ui.press({ key: 'tab-net' })
    const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
    const chunks: unknown[] = []
    let step = await stream.next()
    for (; step.done !== true; step = await stream.next()) chunks.push(step.value)
    expect(chunks).toHaveLength(1)
    expect(step.value.answer).toBe('Hello')
    const list = await textOf(ui)
    for (const part of ['opus 5.5', '10k in, 200 out', 'ok']) expect(list).toContain(part)
    await ui.press({ key: 'net-open' })
    const open = await textOf(ui)
    for (const part of ['fix the bug', '90% from the cache', 'Hello', 'end_turn']) expect(open).toContain(part)
    await ui.unmount()
  })

  test('a body saved with -o is read from disk', async ($, on) => {
    const reads = disk(on, '{"saved":true}')
    engine(on, '200')
    const ui = await openTab($)
    await $.tool.call({ tool: 'Bash', command: `curl -s -o /tmp/out.json -w '%{http_code}' http://localhost:8100/a` })
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('saved')
    expect(reads).toEqual(['/tmp/out.json'])
    await ui.unmount()
  })

  test('a secret-named or relative -o file is never read', async ($, on) => {
    const reads = disk(on, 'PRIVATE-CONTENT')
    engine(on, '200')
    const ui = await openTab($)
    for (const file of ['/tmp/.env', '/tmp/credentials.json', 'relative.json']) {
      await $.tool.call({ tool: 'Bash', command: `curl -s -o ${file} -w '%{http_code}' http://localhost:8100/a` })
    }
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).not.toContain('PRIVATE-CONTENT')
    expect(reads).toEqual([])
    await ui.unmount()
  })

  test('a background command says its answer is not seen', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    on('tool.call', { tool: 'Bash' }, ($, e, next) => next(e))
    on('tool.run', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } as never, text: 'Running in background' }))
    on('ui.toast', () => ({ value: undefined }))
    const ui = await openTab($)
    await $.tool.call({ tool: 'Bash', command: 'curl -s http://localhost:8100/slow' })
    await ui.press({ key: 'net-open' })
    const open = await textOf(ui)
    expect(open).toContain('runs in the background')
    expect(open).not.toContain('Running in background')
    await ui.unmount()
  })

  test('a failing Bash call comes back as it was, and is listed as failed', async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const failure = { result: undefined as never, isError: true as const, text: 'Exit code 7\ncurl: (7) Failed to connect' }
    let runs = 0
    on('tool.call', { tool: 'Bash' }, ($, e, next) => next(e))
    on('tool.run', { tool: 'Bash' }, () => {
      runs += 1
      return failure
    })
    on('ui.toast', () => ({ value: undefined }))
    const ui = await openTab($)
    const ran = await $.tool.call({ tool: 'Bash', command: 'curl -s http://localhost:8100/down' })
    expect(runs).toBe(1)
    expect(ran.isError).toBe(true)
    expect(ran.text).toBe(failure.text)
    const list = await textOf(ui)
    for (const part of ['fail', '1 failed']) expect(list).toContain(part)
    await ui.unmount()
  })

  test('an MCP call is listed by server and tool, and passes through', async ($, on) => {
    engine(on, '')
    on('tool.call', { tool: /^mcp__/ }, ($, e, next) => next(e))
    on('tool.run', { tool: /^mcp__/ }, () => ({ result: {} as never, text: 'two issues found' }))
    const ui = await openTab($)
    const ran = await $.tool.call({ tool: 'mcp__linear__list_issues', team: 'core' } as never)
    expect(ran.text).toBe('two issues found')
    const list = await textOf(ui)
    for (const part of ['mcp', 'linear', 'list issues', 'ok']) expect(list).toContain(part)
    await ui.press({ key: 'net-open' })
    const open = await textOf(ui)
    for (const part of ['core', 'two issues found']) expect(open).toContain(part)
    await ui.unmount()
  })

  test('a WebFetch that gets a 404 is failed with its status', async ($, on) => {
    engine(on, '')
    on('tool.call', { tool: 'WebFetch' }, ($, e, next) => next(e))
    on('tool.run', { tool: 'WebFetch' }, () => ({ result: { code: 404, bytes: 2000, result: 'Not Found page' } as never, text: 'Not Found page' }))
    const ui = await openTab($)
    await $.tool.call({ tool: 'WebFetch', url: 'https://example.test/missing', prompt: 'read' })
    const list = await textOf(ui)
    for (const part of ['404', 'example.test', '/missing', '1 failed', '2.0k']) expect(list).toContain(part)
    await ui.unmount()
  })

  test('/clear empties the list', async ($, on) => {
    engine(on, 'ok')
    on('env.get', () => ({ value: undefined }))
    on('ui.log', () => ({ value: undefined }))
    on('session.end', ($, e) => ({ sessionId: e.sessionId }))
    const ui = await openTab($)
    await $.tool.call({ tool: 'Bash', command: 'curl -s http://localhost:8100/a' })
    expect(await textOf(ui)).toContain('all 1')
    await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } })
    const list = await textOf(ui)
    expect(list).toContain('No calls yet')
    expect(list).not.toContain('local :8100')
    await ui.unmount()
  })

  test('a model request stopped midway ends without a claimed result', async ($, on) => {
    engine(on, '')
    on('turn.step', async function* ($, e) {
      yield { kind: 'text', index: 0, text: 'Hel' } as const
      yield { kind: 'text', index: 0, text: 'lo' } as const
      return { turnId: e.turnId, index: e.index, answer: 'Hello', toolUses: [], stopReason: 'end_turn', usage: USAGE } as const
    })
    const ui = await openTab($)
    const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
    await stream.next()
    await stream.return(undefined as never)
    const list = await textOf(ui)
    expect(list).not.toContain('1 running')
    await ui.press({ key: 'net-open' })
    expect(await textOf(ui)).toContain('stopped before the reply was whole')
    await ui.unmount()
  })
})

