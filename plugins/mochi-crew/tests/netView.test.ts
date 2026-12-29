import { describe, expect, test } from 'claude-code/testing'
import type { NetCall, NetLog, NewCall } from '../hooks/netLog'
import { EMPTY_LOG, addCalls, netText } from '../hooks/netLog'
import type { NetRow } from '../hooks/netView'
import { detailLines, formatBytes, formatMs, netListRows, statusLabel, turnedDetail } from '../hooks/netView'

const DUMMY_KEY = 'sk-test-1234567890abcdefghijklmnop'
const call = (over: Partial<NewCall> = {}): NewCall => ({ kind: 'http', method: 'GET', place: 'local', where: 'local :8100', name: '/v1/call', url: 'http://localhost:8100/v1/call', startedAt: 0, ...over })
const logOf = (...calls: readonly NewCall[]): NetLog => addCalls(EMPTY_LOG, calls).log
const held = (over: Partial<NewCall> = {}): NetCall => logOf(call(over)).calls[0] as NetCall
const textOf = (row: NetRow): string => row.cells.map(cell => cell.text).join('')
const page = (rows: readonly NetRow[]): string => rows.map(textOf).join('\n')
const list = (log: NetLog, columns = 80, budget = 20, isRaw = false, selected: number | null = null): readonly NetRow[] => netListRows(log, 'all', selected, isRaw, columns, budget, 1000)

describe('labels', () => {
  test('sizes and times', async () => {
    expect([0, 999, 1500, 12_000, 2_500_000].map(formatBytes)).toEqual(['0B', '999B', '1.5k', '12k', '2.5M'])
    expect([-5, 999, 1500, 61_000].map(formatMs)).toEqual(['0ms', '999ms', '1.5s', '1m01s'])
  })

  test('status: a code, the worst of several, none for no answer, a word without one', async () => {
    expect(statusLabel(held({ statuses: [200, 500] }))).toBe('500')
    expect(statusLabel(held({ statuses: [0] }))).toBe('none')
    expect(statusLabel(held())).toBe('…')
    expect(statusLabel(held({ outcome: 'done' }))).toBe('–')
  })
})

describe('the list', () => {
  const log = logOf(
    ...Array.from({ length: 30 }, (_, i) => call({ name: `/item/${i}/${'long'.repeat(20)}`, where: 'a-very-long-hostname.example.test', endedAt: i * 100 + 50, startedAt: i * 100, outcome: 'ok', statuses: [200], responseBody: netText('x'.repeat(2000)) })),
  )

  test('call rows stay within the columns, narrow and wide', async () => {
    for (const columns of [36, 40, 49, 50, 73, 74, 100, 160]) {
      for (const row of list(log, columns).filter(one => one.callId !== undefined)) expect(textOf(row).length).toBeLessThanOrEqual(columns)
    }
  })

  test('narrow drops sizes and bars; wide shows both', async () => {
    expect(page(list(log, 40))).not.toContain('2.0k')
    expect(page(list(log, 60))).toContain('2.0k')
    expect(page(list(log, 60))).not.toContain('━')
    expect(page(list(log, 90))).toContain('━')
  })

  test('the window follows the newest, or keeps the picked row in view, within the budget', async () => {
    expect(list(log, 80, 10)).toHaveLength(10)
    expect(list(log, 80, 10).at(-1)?.callId).toBe(30)
    expect(list(log, 80, 10, false, 3).map(row => row.callId)).toContain(3)
    expect(list(log, 80, 1)).toHaveLength(1)
  })

  test('the head counts running, failed and dropped', async () => {
    const some = { ...logOf(call(), call({ outcome: 'failed' })), dropped: 2 }
    const head = textOf(list(some)[0] as NetRow)
    for (const part of ['all 2', '1 running', '1 failed', '2 older dropped']) expect(head).toContain(part)
  })

  test('nothing to list says so, per filter', async () => {
    expect(page(list(EMPTY_LOG))).toContain('No calls yet')
    expect(page(netListRows(logOf(call()), 'mcp', null, false, 80, 10, 0))).toContain('No mcp calls yet')
  })

  test('a secret in a path is masked until asked for', async () => {
    const secret = logOf(call({ name: `/a?api_key=${DUMMY_KEY}` }))
    expect(page(list(secret, 160))).not.toContain('sk-test-12')
    expect(page(list(secret, 160, 20, true))).toContain('sk-test-12')
  })

  test('control characters never reach the screen', async () => {
    const odd = logOf(call({ name: '/a\u001b[31m\nb', where: 'h\u202e' }))
    for (const row of list(odd)) for (const cell of row.cells) expect(cell.text).not.toMatch(/[\u0000-\u001f\u202e]/)
  })
})

describe('the open call', () => {
  const full = held({
    endedAt: 40, outcome: 'failed', statuses: [404], requestHeaders: [`x-api-key: ${DUMMY_KEY}`], requestBody: netText(`{"token":"${DUMMY_KEY}"}`),
    responseHeaders: ['content-type: text/plain'], responseBody: netText('a\tb\u001b[2J\r\nsecond'), command: netText(`curl -H 'authorization: Bearer ${DUMMY_KEY}' x`),
  })

  test('every part is there, masked, JSON laid out', async () => {
    const text = page(detailLines(full, false, 80, 100))
    for (const part of ['url: http://localhost:8100/v1/call', 'status: 404', 'time: 40ms', 'request headers', 'response headers', '"token"', 'second', 'command']) expect(text).toContain(part)
    expect(text).not.toContain(DUMMY_KEY)
  })

  test('raw shows secrets as they are', async () => {
    expect(page(detailLines(full, true, 80, 100))).toContain(DUMMY_KEY)
  })

  test('lines are wrapped to the width and hold no control characters', async () => {
    for (const isRaw of [false, true]) {
      for (const row of detailLines(full, isRaw, 20, 100).filter(one => /^s\d+-\d+$/.test(one.key))) {
        expect(textOf(row).length).toBeLessThanOrEqual(20)
        expect(textOf(row)).not.toMatch(/[\u0000-\u001f]/)
      }
    }
  })

  test('a cut body says how long it was', async () => {
    const text = page(detailLines(held({ responseBody: { text: 'abc', length: 5000 } }), false, 40, 0))
    expect(text).toContain('cut: 5.0k in all')
  })

  test('masking a long line with no secret does not shorten it', async () => {
    const long = held({ responseBody: netText(`${'word '.repeat(600)}THE-END`) })
    const joined = (isRaw: boolean): string => detailLines(long, isRaw, 100, 0).map(textOf).join('')
    expect(joined(true)).toContain('THE-END')
    expect(joined(false)).toContain('THE-END')
  })

  test('a model call shows its first-token time while masked', async () => {
    const model = held({ kind: 'model', model: { model: 'claude-opus-5-5', messageCount: 1, firstTokenMs: 420, stopReason: null, usage: null } })
    expect(page(detailLines(model, false, 80, 0))).toContain('first reply after: 420ms')
  })

  test('paging stays put at either end', async () => {
    expect(turnedDetail(0, -1, 50, 10)).toBe(0)
    expect(turnedDetail(5, -1, 50, 10)).toBe(0)
    expect(turnedDetail(0, 1, 50, 10)).toBe(10)
    expect(turnedDetail(40, 1, 50, 10)).toBe(40)
  })
})
