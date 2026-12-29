import { describe, expect, test } from 'claude-code/testing'
import { parseCommand } from '../hooks/netParse'
import type { HttpReply } from '../hooks/netResponse'
import { readReplies } from '../hooks/netResponse'

const replies = (command: string, output: string): readonly HttpReply[] => readReplies(parseCommand(command), output)
const statuses = (command: string, output: string): readonly (readonly number[])[] => replies(command, output).map(reply => reply.statuses)
const CODE = `-w '\\n%{http_code}'`

describe('one request whose output is its own', () => {
  test('the status curl was asked to print is taken from the end, and the rest is the body', async () => {
    expect(replies(`curl -s http://h ${CODE}`, '{"a":200}\n404')).toEqual([{ statuses: [404], headers: [], body: '{"a":200}\n' }])
  })

  test('without -w nothing is guessed, however the body looks', async () => {
    expect(replies('curl -s http://h', 'HTTP/1.1 500\n404')).toEqual([{ statuses: [], headers: [], body: 'HTTP/1.1 500\n404' }])
    expect(statuses(`curl -s -w '%{time_total}' http://h`, '200')).toEqual([[]])
  })

  test('-w that did not print leaves the output whole', async () => {
    expect(replies(`curl -w 'status=%{http_code}' http://h`, 'curl: (7) refused')).toEqual([{ statuses: [], headers: [], body: 'curl: (7) refused' }])
  })

  test('-w with other variables round the status', async () => {
    expect(replies(`curl -w '\\nHTTP %{http_code} in %{time_total}s\\n' http://h`, 'ok\nHTTP 201 in 0.02s\n')[0]).toMatchObject({ statuses: [201], body: 'ok\n' })
  })

  test('-i gives the last header block after redirects', async () => {
    const output = 'HTTP/1.1 302 Found\r\nlocation: /b\r\n\r\nHTTP/1.1 200 OK\r\ncontent-type: text/plain\r\n\r\nhello'
    expect(replies('curl -siL http://h', output)).toEqual([{ statuses: [200], headers: ['content-type: text/plain'], body: 'hello' }])
    expect(replies('curl -I http://h', 'HTTP/2 204\r\nx: 1\r\n')[0]).toMatchObject({ statuses: [204], headers: ['x: 1'], body: '' })
  })

  test('a body sent to a file leaves only what -w printed, once', async () => {
    const command = `curl -s -o /dev/null -w '%{http_code}' http://h`
    expect(replies(command, '503')).toEqual([{ statuses: [503], headers: [], body: null }])
    expect(statuses(command, '200 and 201')).toEqual([[]])
    expect(statuses('curl -o a.json http://h', '200')).toEqual([[]])
  })

  test('a loop keeps every status only when the body is elsewhere', async () => {
    expect(statuses(`for i in 1 2; do curl -o /dev/null ${CODE} http://h; done`, '\n200\n\n429')).toEqual([[200, 429]])
    expect(replies(`for i in 1 2; do curl ${CODE} http://h; done`, 'a\n200\nb\n200')).toEqual([{ statuses: [], headers: [], body: null }])
  })

  test('a captured request takes nothing from the output', async () => {
    expect(replies(`X=$(curl ${CODE} http://h)`, '200')).toEqual([{ statuses: [], headers: [], body: null }])
  })
})

describe('a command that prints other things too', () => {
  const two = `curl -s -o /dev/null ${CODE} http://h/a; curl -s -o /dev/null ${CODE} http://h/b; ls`

  test('bare codes are taken only when their count matches the requests', async () => {
    expect(statuses(two, '200\n404\nfile')).toEqual([[200], [404]])
    expect(statuses(two, '200\nfile')).toEqual([[], []])
    expect(statuses(two, '200\n404\n500')).toEqual([[], []])
    expect(statuses(two, 'v1.200\n10:404\n200ms')).toEqual([[], []])
  })

  test('distinct texts are matched each to its own request', async () => {
    const command = `curl -o /dev/null -w 'a=%{http_code}\\n' http://h/a; curl -o /dev/null -w 'b=%{http_code}\\n' http://h/b; ls`
    expect(statuses(command, 'b=500\na=200')).toEqual([[200], [500]])
  })

  test('requests asking the same way are matched in order, and ones that did not ask stay empty', async () => {
    const command = `curl http://h/x; curl -o /dev/null -w 'got %{http_code}\\n' http://h/y; ls`
    expect(statuses(command, 'got 201\n200')).toEqual([[], [201]])
  })

  test('a loop needs text of its own, and nothing shares it', async () => {
    const loop = (writeOut: string): string => `for i in 1 2; do curl -o /dev/null -w '${writeOut}' http://h; done; ls`
    expect(statuses(loop('%{http_code}\\n'), '200\n200')).toEqual([[]])
    expect(statuses(loop('code=%{http_code}\\n'), 'code=200\ncode=500')).toEqual([[200, 500]])
  })

  test('a captured request is left out of the count', async () => {
    const command = `X=$(curl ${CODE} http://h/a); curl -o /dev/null ${CODE} http://h/b; ls`
    expect(statuses(command, '200')).toEqual([[], [200]])
  })

  test('no requests, no replies', async () => {
    expect(replies('ls', '200')).toEqual([])
  })
})
