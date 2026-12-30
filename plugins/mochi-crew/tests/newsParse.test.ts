import { describe, expect, test } from 'claude-code/testing'

import type { NewsEntry } from '../hooks/newsParse'
import { commandOf, compareVersions, docsQuery, docsUrl, entriesFor, explainPrompt, isForYou, nextNewsFilter, parseChangelog, parseDocs, plainReply, releasesToShow, summaryId, summaryPrompt } from '../hooks/newsParse'

const MAC = { platform: 'macos', provider: 'subscription' }
const entry = (text: string): NewsEntry => parseChangelog(`## 2.0.0\n\n- ${text}\n`)[0]?.entries[0] as NewsEntry

describe('reading the changelog', () => {
  test('each line gets its version, kind, area and title', async () => {
    const releases = parseChangelog('# Changelog\n\n## 2.1.3\r\n\r\n- Added `/x`\r\n- [VSCode] Fixed a crash\n- Windows: Improved paths\n- You can now wait\n\n## [2.1.2]\n\n- Bug fixes and reliability improvements\n\n## Unreleased\n\n- Added nothing\n')
    expect(releases.map(({ version, entries }) => [version, entries.length])).toEqual([['2.1.3', 4], ['2.1.2', 0]])
    expect(releases[0]?.entries.map(({ kind, area, title }) => [kind, area, title])).toEqual([
      ['new', null, '`/x`'], ['fixed', 'VSCode', 'A crash'], ['better', 'Windows', 'Paths'], ['changed', null, 'You can now wait'],
    ])
    expect(parseChangelog('')).toEqual([])
    // A word every object has is no verb.
    expect(entry('constructor calls changed').kind).toBe('changed')
  })

  test('versions compare by number, and only what is unread up to this version shows', async () => {
    expect(compareVersions('2.1.10', '2.1.9')).toBeGreaterThan(0)
    expect(compareVersions('2.1.9', '2.1.9')).toBe(0)
    const releases = parseChangelog(['2.1.12', '2.1.11', '2.1.10', '2.1.9', '2.1.8', '2.1.7'].map(version => `## ${version}\n\n${version === '2.1.10' ? '' : '- Added a\n'}`).join('\n'))
    const shown = (seen: string | null, earlier = 0) => releasesToShow(releases, '2.1.11', seen, earlier).map(({ version }) => version)
    expect(shown('2.1.8')).toEqual(['2.1.11', '2.1.9'])
    expect(shown(null)).toEqual(['2.1.11', '2.1.9', '2.1.8'])
    expect(shown('2.1.11')).toEqual([])
    expect(shown('2.1.11', 2)).toEqual(['2.1.11', '2.1.9'])
  })

  test('other apps, systems, providers and admin settings are not for this setup', async () => {
    for (const text of ['[VSCode] Added a', 'Windows: Added a', '[Linux] Added a', 'Added a on Bedrock', 'Added the managed setting `x`', 'Added `OTEL_LOG_X`', 'Added a (`/fast`) on Google Cloud, except in Claude Desktop', 'Changed animations to hold still on Linux when asked', 'Changed a in Claude Desktop on third-party providers', 'Changed suggestions in cloud sessions, the desktop app and VS Code']) expect([text, isForYou(entry(text), MAC)]).toEqual([text, false])
    for (const text of ['Added a', '[macOS] Added a', 'Added a, except on Bedrock', 'Mods: Added a', 'Added Shift+Up to set effort; not on Claude apps gateway or with telemetry off', 'Changed saved picks to move (on Enterprise, once an admin allows it)', 'Added sending files. On Team and Enterprise, an owner turns it on', 'Added a on macOS and Linux', 'Added a, except on third-party providers', 'Changed new sessions, in the terminal and in VS Code']) expect([text, isForYou(entry(text), MAC)]).toEqual([text, true])
    expect(isForYou(entry('Windows: Added a'), { platform: 'windows', provider: 'bedrock' })).toBe(true)
    expect(isForYou(entry('Added a on Bedrock'), { platform: 'macos', provider: 'bedrock' })).toBe(true)
  })

  test('highlights put new commands and keys first; fixes and all hold the rest', async () => {
    const releases = parseChangelog('## 2.0.0\n\n- Fixed `/a`\n- Changed `/b`\n- Added a thing\n- Added a `--flag`\n- Added Shift+Up to go up\n- Added `/c`\n- Improved speed\n- [VSCode] Added d\n')
    const titles = (filter: 'highlights' | 'fixes' | 'all') => entriesFor(releases, filter, MAC).map(({ title }) => title)
    expect(titles('highlights')).toEqual(['Shift+Up to go up', '`/c`', 'A `--flag`', 'A thing', '`/b`'])
    expect(titles('fixes')).toEqual(['Speed', '`/a`'])
    expect(titles('all')).toHaveLength(8)
    expect([nextNewsFilter('highlights'), nextNewsFilter('fixes'), nextNewsFilter('all')]).toEqual(['fixes', 'all', 'highlights'])
  })

  test('a command is read without its placeholders; a path or a removed one is none', async () => {
    const commands = ['Added `/code-review --stack <base>`', 'Added `/effort`', 'Fixed `/v1/messages`', 'Removed `/old`', 'Added `/a; rm -rf ~`', 'Added a thing', 'Changed `/release-notes` to `/changelog`', 'Changed plugins to load on their own, instead of on `/reload-plugins`'].map(text => commandOf(entry(text)))
    expect(commands).toEqual(['/code-review --stack', '/effort', null, null, null, null, '/changelog', null])
  })
})

describe('docs and prompts', () => {
  const ANSWER = '# Search results\n\n## 2.1.352\n\nSource: https://code.claude.com/docs/en/changelog#x\nPath: a\nScore: 1\n\nAdded it\n\n## Review a `stack`\n\nSource: https://code.claude.com/docs/en/code-review#stack\nPath: Code review\nScore: 0.9\n\n### Review a `stack`\n\nUse **it** with [flags](/en/flags).\n\n<Note>\nMind this.\n</Note>\n\n## Other\n\nSource: https://code.claude.com/docs/en/other\n\nNo\n'

  test('the first section that is not the changelog again is taken, as plain text', async () => {
    expect(parseDocs(ANSWER)).toEqual({ title: 'Review a stack', url: 'https://code.claude.com/docs/en/code-review#stack', text: 'Use it with flags.\n\nMind this.' })
    expect(parseDocs('# Search results\n')).toBe(null)
    expect(parseDocs('## A\n\nSource: https://elsewhere.example.com/a\n\nx\n')).toBe(null)
  })

  test('the search asks for the names first and only the docs site', async () => {
    const one = entry('Added `/code-review --stack` (see https://example.com/x) to review a stack')
    expect(docsQuery(one)).toBe('/code-review --stack to review a stack')
    expect(docsUrl(one).startsWith('https://code.claude.com/docs/.well-known/search?q=%2Fcode-review')).toBe(true)
    expect(docsQuery(entry(`Added ${'word '.repeat(200)}`)).length).toBeLessThanOrEqual(200)
  })

  test('broken text from outside is read in no time', async () => {
    const started = Date.now()
    for (const piece of ['![', '[', '\n', '(', '`A', '<A']) {
      const long = piece.repeat(100_000)
      parseDocs(`## A\n\nSource: https://code.claude.com/docs/en/a\n\n${long}`)
      plainReply(long)
      const releases = parseChangelog(`## 2.0.0\n\n- Added ${long.replace(/\n/g, ' ')}\n`)
      for (const one of entriesFor(releases, 'highlights', MAC)) docsQuery(one)
    }
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  test('prompts hold the entry and its docs, and a long list is cut', async () => {
    const one = entry('Added `/x`')
    expect(explainPrompt(one, parseDocs(ANSWER)).prompt).toContain('Use it with flags.')
    expect(explainPrompt(one, null).prompt).toContain('No documentation was found')
    const many = Array.from({ length: 200 }, () => entry(`Added ${'a'.repeat(400)}`))
    expect(summaryPrompt(many).prompt.length).toBeLessThan(26_000)
    expect(summaryId([one])).not.toBe(summaryId([one, one]))
    expect(plainReply('## Title\n\n**What it is:** a `key`')).toBe('Title\n\nWhat it is: a `key`')
  })
})
