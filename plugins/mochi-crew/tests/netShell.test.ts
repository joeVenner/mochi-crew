import { describe, expect, test } from 'claude-code/testing'
import type { ShellPart } from '../hooks/netShell'
import { shellParts, shellWords } from '../hooks/netShell'

const wordsOf = (command: string): readonly (readonly string[])[] => shellParts(command).map(part => part.words)
const words = (text: string, vars: ReadonlyArray<readonly [string, string]> = []): readonly string[] => shellWords(text, new Map(vars))
const named = (command: string, program: string): ShellPart | undefined => shellParts(command).find(part => part.words[0] === program)

describe('shellWords', () => {
  test('quotes are removed and what they hold stays one word', async () => {
    expect(words(`curl 'http://h/a b' "x y" z''w ""`)).toEqual(['curl', 'http://h/a b', 'x y', 'zw', ''])
  })

  test('backslashes: kept in single quotes, escape in double quotes only what the shell does', async () => {
    expect(words(`'a\\nb' "a\\nb" "q\\"q" a\\ b`)).toEqual(['a\\nb', 'a\\nb', 'q"q', 'a b'])
  })

  test('a known variable is filled in, an unknown or single-quoted one stays', async () => {
    expect(words(`$U/x \${U}/y "$U" '$U' $NOPE $`, [['U', 'http://h']])).toEqual(['http://h/x', 'http://h/y', 'http://h', '$U', '$NOPE', '$'])
  })

  test('an unclosed quote runs to the end without throwing', async () => {
    expect(words(`curl 'http://h`)).toEqual(['curl', 'http://h'])
  })
})

describe('shellParts', () => {
  test('a line continuation joins the command', async () => {
    expect(wordsOf('curl -s \\\n  -X POST \\\n  http://h/x')).toEqual([['curl', '-s', '-X', 'POST', 'http://h/x']])
  })

  test('a variable set earlier in the line is used; one set from a variable is forgotten', async () => {
    expect(wordsOf('B=http://localhost:1; curl $B/a')).toEqual([['curl', 'http://localhost:1/a']])
    expect(wordsOf('B=http://h; B=$OTHER; curl $B/a')).toEqual([['curl', '$B/a']])
    expect(wordsOf('export B=http://h && curl "$B"')).toEqual([['curl', 'http://h']])
  })

  test('commands in a loop are marked, and the loop variable is not filled in', async () => {
    const parts = shellParts('id=7; for id in 1 2; do curl http://h/$id; done; curl http://h/after')
    const curls = parts.filter(part => part.words[0] === 'curl')
    expect(curls.map(part => part.isLoop)).toEqual([true, false])
    expect(curls[0]?.words[1]).toBe('http://h/$id')
  })

  test('a substitution is captured unless echo prints it', async () => {
    expect(named('X=$(curl -s http://h)', 'curl')?.isCaptured).toBe(true)
    expect(named('echo "got: $(curl -s http://h)"', 'curl')?.isCaptured).toBe(false)
    expect(named('echo "$(curl -s http://h)" | jq .', 'curl')?.isCaptured).toBe(true)
    expect(named('test "$(curl -s http://h)" = ok', 'curl')?.isCaptured).toBe(true)
  })

  test('a substitution in single quotes is only text', async () => {
    expect(wordsOf(`echo '$(curl http://h)'`)).toEqual([['echo', '$(curl http://h)']])
  })

  test('a pipe captures the command before it only', async () => {
    expect(shellParts('curl http://h | jq .').map(part => part.isCaptured)).toEqual([true, false])
  })

  test('a heredoc is data for its command, not commands', async () => {
    const parts = shellParts(`curl -d @- http://h <<'EOF'\n{"a":1}; curl http://no\nEOF\necho done`)
    expect(parts.map(part => part.words[0])).toEqual(['curl', 'echo'])
    expect(parts[0]?.stdin).toBe('{"a":1}; curl http://no')
  })

  test('a script written to a file is not run', async () => {
    expect(wordsOf("cat > s.sh <<'EOF'\ncurl http://h\nEOF").map(line => line[0])).toEqual(['cat'])
  })

  test('a substitution is still found after a comment with an apostrophe', async () => {
    expect(wordsOf("# what's running\nSTATUS=$(curl -s http://localhost:3000/health)")).toContainEqual(['curl', '-s', 'http://localhost:3000/health'])
  })

  test('malformed input never throws', async () => {
    const odd = ['', '   ', "'", '"', '$(', '$(curl "', '\\', '<<', "<<'EOF'", '((((', '$((1+2))', 'a=$($($($($($(curl x))))))', '${', ';;;|||&&&']
    for (const command of odd) expect(Array.isArray(shellParts(command))).toBe(true)
    expect(Array.isArray(shellParts('curl http://h '.repeat(10_000)))).toBe(true)
  })
})
