import { describe, expect, test } from 'claude-code/testing'
import type { HttpRequest } from '../hooks/netParse'
import { parseCommand, targetOf } from '../hooks/netParse'

const DUMMY_KEY = 'sk-test-1234567890abcdefghijklmnop'
const all = (command: string): readonly HttpRequest[] => parseCommand(command).requests
const one = (command: string): HttpRequest => {
  const requests = all(command)
  expect(requests).toHaveLength(1)
  return requests[0] as HttpRequest
}
const seen = (command: string): readonly (readonly [string, string])[] => all(command).map(request => [request.method, request.url] as const)

describe('curl', () => {
  test('a flag cluster is taken apart, value attached or next', async () => {
    expect(seen('curl -sSXPOST http://h/a')).toEqual([['POST', 'http://h/a']])
    expect(seen('curl -sX delete http://h/a')).toEqual([['DELETE', 'http://h/a']])
    expect(one('curl -sSo/dev/null http://h/a').outFile).toBe('/dev/null')
    expect(one('curl -si http://h/a').hasHeadersInOutput).toBe(true)
  })

  test('data, json, form, user and upload set method, body and headers', async () => {
    expect(one(`curl -d a=1 -d b=2 http://h`)).toMatchObject({ method: 'POST', body: 'a=1&b=2' })
    expect(one(`curl --json '{"a":1}' http://h`)).toMatchObject({ method: 'POST', body: '{"a":1}', headers: ['content-type: application/json'] })
    expect(one('curl -F file=@a.png -F name=x http://h')).toMatchObject({ method: 'POST', body: 'file=@a.png\nname=x' })
    expect(one(`curl -u me:pw --oauth2-bearer ${DUMMY_KEY} -b s=1 http://h`).headers).toEqual(['cookie: s=1', 'authorization: Basic me:pw', `authorization: Bearer ${DUMMY_KEY}`])
    expect(one('curl -T a.txt http://h').method).toBe('PUT')
    expect(one('curl -I http://h')).toMatchObject({ method: 'HEAD', hasHeadersInOutput: true })
    expect(one('curl -G -d q=1 http://h').method).toBe('GET')
  })

  test('quoted URLs keep their query; several URLs are several requests', async () => {
    expect(one('curl "http://h/a?x=1&y=2;z"').url).toBe('http://h/a?x=1&y=2;z')
    expect(seen('curl --url http://h/a http://h/b')).toHaveLength(2)
    expect(one('curl --max-time 5 --retry 3 --connect-timeout 2 http://h').url).toBe('http://h')
  })

  test('continuations, earlier variables, unknown ones and loops', async () => {
    expect(one('curl -s \\\n -H "a: b" \\\n http://h/x').headers).toEqual(['a: b'])
    expect(one('API=http://localhost:8100; curl $API/v1').url).toBe('http://localhost:8100/v1')
    expect(one('curl $API/v1').url).toBe('$API/v1')
    expect(one('for i in 1 2 3; do curl http://h/$i; done')).toMatchObject({ isLoop: true, url: 'http://h/$i' })
  })

  test('captured or printed', async () => {
    expect(one('BODY=$(curl -s http://h)').isCaptured).toBe(true)
    expect(one('echo "$(curl -s http://h)"').isCaptured).toBe(false)
    expect(one('curl -s http://h | head').isCaptured).toBe(true)
  })

  test('heredoc as data, and as the content of a file that is not run', async () => {
    expect(one(`curl --data-binary @- http://h <<EOF\n{"k":1}\nEOF`).body).toBe('{"k":1}')
    expect(all("cat > t.sh <<'EOF'\ncurl http://h\nEOF\nchmod +x t.sh")).toEqual([])
  })

  test('redirects name the file; error redirects do not', async () => {
    expect(one('curl http://h > /tmp/a.json').outFile).toBe('/tmp/a.json')
    expect(one('curl http://h >>log 2>/dev/null').outFile).toBe('log')
    expect(one('curl http://h 2>&1').outFile).toBeNull()
    expect(one('curl -O http://h/f.zip').outFile).toBe('')
  })

  test('an XML body is a body, not an input redirect', async () => {
    expect(one(`curl -d '<ping/>' http://localhost:8080/soap`)).toMatchObject({ method: 'POST', url: 'http://localhost:8080/soap', body: '<ping/>' })
  })

  test('a readiness loop is seen: until and while conditions are commands', async () => {
    expect(seen('until curl -sf http://localhost:3000/health; do sleep 1; done')).toEqual([['GET', 'http://localhost:3000/health']])
    expect(seen('while ! curl -s localhost:3000; do sleep 1; done')).toEqual([['GET', 'localhost:3000']])
  })
})

describe('other programs', () => {
  test('wget', async () => {
    expect(one('wget -qO- http://h/a')).toMatchObject({ tool: 'wget', method: 'GET', outFile: null })
    expect(one('wget -O /tmp/a --header "a: b" --post-data x=1 http://h')).toMatchObject({ method: 'POST', body: 'x=1', outFile: '/tmp/a', headers: ['a: b'] })
    expect(one('wget http://h/f').outFile).toBe('')
  })

  test('the file of wget -qO is not a second URL', async () => {
    expect(seen('wget -qO /tmp/a.json http://h/a')).toEqual([['GET', 'http://h/a']])
  })

  test('httpie and xh, with the :port shorthand', async () => {
    expect(one('http :8000/x').url).toBe('http://localhost:8000/x')
    expect(one('http POST :8000/x name=a X-Key:1')).toMatchObject({ method: 'POST', body: 'name=a', headers: ['X-Key:1'] })
    expect(one('xh example.com q:=1')).toMatchObject({ tool: 'xh', method: 'POST' })
    expect(all('http --help')).toEqual([])
  })

  test('gh api and gh pr', async () => {
    expect(seen('gh api repos/o/r/issues')).toEqual([['GET', 'https://api.github.com/repos/o/r/issues']])
    expect(seen('gh api -X PATCH /repos/o/r -f name=x')).toEqual([['PATCH', 'https://api.github.com/repos/o/r']])
    expect(seen('gh api graphql -f query=q')).toEqual([['POST', 'https://api.github.com/graphql']])
    expect(seen('gh pr view 12')).toEqual([['GH', 'https://api.github.com/pr view']])
    expect(all('gh auth status')).toEqual([])
  })

  test('an inline script is one row naming its URLs; a script file is not opened', async () => {
    const script = one(`python3 - <<'EOF'\nimport requests\nrequests.get("http://localhost:8000/a")\nrequests.get("https://api.test/b")\nEOF`)
    expect(script).toMatchObject({ method: 'SCRIPT', url: 'http://localhost:8000/a', body: 'http://localhost:8000/a\nhttps://api.test/b' })
    expect(one(`node -e "fetch('https://api.test/x').then(r => r.text())"`).url).toBe('https://api.test/x')
    expect(all('python3 fetch.py https://api.test')).toEqual([])
    expect(all(`python3 -c "print('https://api.test')"`)).toEqual([])
  })
})

describe('commands with no request', () => {
  test('naming a program is not running it', async () => {
    for (const command of ['ls -la', 'echo "curl http://h"', 'grep -r curl .', 'git commit -m "add https support"', 'curl --version', 'command -v curl', '# curl http://h']) {
      expect(all(command)).toEqual([])
    }
  })

  test('malformed input never throws', async () => {
    const odd = ['curl', 'curl -', 'curl -X', 'curl -H', "curl 'http://h", 'curl $(', 'curl <<', 'curl >', 'wget', 'wget -O', 'http', 'http POST', 'gh', 'gh api', 'https ://', '\u0000curl \u001b[31m']
    for (const command of odd) expect(Array.isArray(parseCommand(command).requests)).toBe(true)
  })

  test('output is the requests own only when nothing else speaks', async () => {
    expect(parseCommand('cd a && curl http://h').isOutputOwn).toBe(true)
    expect(parseCommand('curl http://h; echo').isOutputOwn).toBe(true)
    expect(parseCommand('curl http://h; echo 200').isOutputOwn).toBe(false)
    expect(parseCommand('curl http://h; ls').isOutputOwn).toBe(false)
  })
})

describe('targetOf', () => {
  test('this machine and private networks are local, with 172.16/12 bounds', async () => {
    for (const host of ['localhost', 'api.localhost', 'mac.local', '127.0.0.1', '0.0.0.0', '[::1]', '10.1.2.3', '192.168.0.9', '172.16.0.1', '172.31.255.255', 'host.docker.internal']) {
      expect(targetOf(`http://${host}/x`).place).toBe('local')
    }
    for (const host of ['172.15.0.1', '172.32.0.1', 'example.com', '10.0.0.1.example.com', 'localhost.example.com', '192.169.0.1', '11.0.0.1']) {
      expect(targetOf(`http://${host}/x`).place).toBe('external')
    }
  })

  test('port and path as shown, and userinfo left out of the host', async () => {
    expect(targetOf('localhost:8100/v1?q=1#f')).toEqual({ place: 'local', where: 'local :8100', path: '/v1?q=1' })
    expect(targetOf('https://localhost')).toEqual({ place: 'local', where: 'local :443', path: '/' })
    expect(targetOf('https://me:pw@api.test:444/a')).toEqual({ place: 'external', where: 'api.test:444', path: '/a' })
    expect(targetOf('http://me@localhost/a').where).toBe('local :80')
    expect(targetOf('http://10.0.0.5:9000').where).toBe('10.0.0.5:9000')
  })

  test('a host hidden in a variable is unknown, not guessed', async () => {
    expect(targetOf('$API/v1')).toMatchObject({ place: 'unknown', where: '$API', path: '/v1' })
    expect(targetOf('').place).toBe('unknown')
  })
})
