import { describe, expect, test } from 'claude-code/testing'
import type { NetCall, NetLog, NewCall } from '../hooks/netLog'
import { EMPTY_LOG, MAX_BODY, addCalls, changeCall, filterCalls, movedSelection, netText, nextFilter, outcomeOfStatuses, selectedCall } from '../hooks/netLog'

const call = (over: Partial<NewCall> = {}): NewCall => ({ kind: 'http', method: 'GET', place: 'local', where: 'local :1', name: '/', url: 'http://localhost:1', startedAt: 0, ...over })
const logOf = (...calls: readonly NewCall[]): NetLog => addCalls(EMPTY_LOG, calls).log
const ids = (calls: readonly NetCall[]): readonly number[] => calls.map(one => one.id)

describe('the log', () => {
  test('calls get ids in order and start running', async () => {
    const added = addCalls(EMPTY_LOG, [call(), call()])
    expect(added.ids).toEqual([1, 2])
    expect(added.log.calls[0]).toMatchObject({ outcome: 'running', endedAt: null, statuses: [], isTimeOwn: true })
  })

  test('past 500 the oldest go and are counted, and their late results change nothing', async () => {
    const { log } = addCalls(EMPTY_LOG, Array.from({ length: 503 }, () => call()))
    expect(log.calls).toHaveLength(500)
    expect(log.dropped).toBe(3)
    expect(log.calls[0]?.id).toBe(4)
    expect(changeCall(log, 1, { outcome: 'ok' })).toBe(log)
  })

  test('a kept body is cut, and says how long it was', async () => {
    const kept = netText('x'.repeat(MAX_BODY + 10))
    expect(kept.text).toHaveLength(MAX_BODY)
    expect(kept.length).toBe(MAX_BODY + 10)
  })

  test('over the total the oldest bodies and command go, the newest stay', async () => {
    const body = netText('x'.repeat(60))
    const log = logOf(call({ responseBody: body, command: netText('curl') }), call({ responseBody: body }), call())
    const changed = changeCall(log, 3, { responseBody: body }, 130)
    expect(changed.calls.map(one => one.responseBody?.text.length ?? 0)).toEqual([0, 60, 60])
    expect(changed.calls[0]?.command).toBeUndefined()
    expect(changed.calls[0]?.note).toContain('dropped')
  })

  test('a late result for a call whose bodies were dropped still lands, within the total', async () => {
    const body = netText('x'.repeat(60))
    const log = changeCall(logOf(call({ requestBody: body }), call({ requestBody: body })), 2, { outcome: 'ok' }, 100)
    expect(log.calls[0]?.requestBody).toBeNull()
    const late = changeCall(log, 1, { outcome: 'ok', responseBody: netText('late') }, 100)
    const total = late.calls.reduce((sum, one) => sum + (one.requestBody?.text.length ?? 0) + (one.responseBody?.text.length ?? 0), 0)
    expect(late.calls[0]?.outcome).toBe('ok')
    expect(total).toBeLessThanOrEqual(100)
  })
})

describe('filters and selection', () => {
  const log = logOf(call(), call({ place: 'external' }), call({ kind: 'model', place: 'external' }), call({ kind: 'mcp', place: 'unknown' }))

  test('each filter keeps its own, local and external being HTTP only', async () => {
    expect(ids(filterCalls(log.calls, 'all'))).toEqual([1, 2, 3, 4])
    expect(ids(filterCalls(log.calls, 'local'))).toEqual([1])
    expect(ids(filterCalls(log.calls, 'external'))).toEqual([2])
    expect(ids(filterCalls(log.calls, 'model'))).toEqual([3])
    expect(ids(filterCalls(log.calls, 'mcp'))).toEqual([4])
  })

  test('filters go round', async () => {
    expect(['all', 'local', 'external', 'model', 'mcp', 'command'].map(one => nextFilter(one as never))).toEqual(['local', 'external', 'model', 'mcp', 'command', 'all'])
  })

  test('the pick moves, stops at the first and follows again past the newest', async () => {
    expect(movedSelection(log.calls, null, -1)).toBe(3)
    expect(movedSelection(log.calls, 1, -1)).toBe(1)
    expect(movedSelection(log.calls, 3, 1)).toBe(4)
    expect(movedSelection(log.calls, 4, 1)).toBeNull()
    expect(movedSelection(log.calls, 999, -1)).toBe(3)
    expect(movedSelection([], 1, 1)).toBeNull()
  })

  test('the picked call, or the newest when it is gone', async () => {
    expect(selectedCall(log.calls, 2)?.id).toBe(2)
    expect(selectedCall(log.calls, 999)?.id).toBe(4)
    expect(selectedCall([], null)).toBeUndefined()
  })

  test('outcome by statuses', async () => {
    expect([[], [200], [302], [404], [200, 0]].map(outcomeOfStatuses)).toEqual(['done', 'ok', 'ok', 'failed', 'failed'])
  })
})
