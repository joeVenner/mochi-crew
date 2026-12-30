import { expect, describe, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]
type Finder = { find: (q: { type: string; text: string }) => Promise<unknown> }

const PANE = { component: 'Pane', requestId: 'mochi-crew' } as const
const PROPS = { title: 'Mochi', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as const

/** A repository whose uncommitted files and commit a test moves by hand. */
const repository = (on: On) => {
  const repo = { head: 'a'.repeat(40), sizes: { 'old.ts': 1 } as Record<string, number>, committed: '', hasPane: true, asked: [] as string[] }
  const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '' } }) as never
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 's' }) as never)
  on('ui.log', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: repo.hasPane ? [{ id: 'mochi-crew' }] : [] }) as never)
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('fs.stat', ($, e) => {
    const size = repo.sizes[e.path.replace('/repo/', '')]
    if (e.path !== '/repo' && size === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file', size: size ?? 0, mtimeMs: 1, realPath: e.path } } as never
  })
  on('process.run', ($, e) => {
    const line = e.argv.join(' ')
    if (line.includes('status --porcelain')) repo.asked.push(line)
    if (line.includes('status --porcelain')) return ok(Object.keys(repo.sizes).map(path => ` M ${path}\0`).join(''))
    if (line.includes('--show-prefix')) return ok('\n')
    if (line.includes('--verify')) return ok(`${repo.head}\n`)
    if (line.includes('--name-only')) return ok(repo.committed)
    return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
  })
  return repo
}

const shows = async (ui: Finder, text: string) => {
  for (let i = 0; i < 100 && (await ui.find({ type: 'Text', text })) === undefined; i += 1) await Promise.resolve()
  expect([text, (await ui.find({ type: 'Text', text })) !== undefined]).toEqual([text, true])
}
const done = (turnId: string) => ({ answer: 'ok', durationMs: 1000, isAborted: false, turnId, reason: 'answer' as const })

describe('files a message changed', () => {
  test('a shell command\'s edits and commits count, files changed before do not', async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const repo = repository(on)
    await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'desktop', ...PANE, props: PROPS })
    await $.turn.start({ text: 'write it', turnId: 't1' })
    await clock.advance(100)
    repo.sizes = { ...repo.sizes, 'new.ts': 3 }
    repo.head = 'b'.repeat(40)
    repo.committed = 'made.ts\0'
    await $.turn.complete(done('t1'))
    await clock.advance(100)
    await shows(ui, '2 files changed')
    await shows(ui, 'new.ts, made.ts')
    expect(await ui.find({ type: 'Text', text: 'old.ts' })).toBeUndefined()
    await ui.unmount()
  })

  test('a subagent\'s own run neither counts as the message nor hides what it changed', async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const repo = repository(on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: {} as never, text: 'ok' }))
    await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'mochi-crew', surface: 'desktop', ...PANE, props: PROPS })
    await $.turn.start({ text: 'delegate it', turnId: 't1' })
    await clock.advance(100)
    await $.tool.call({ tool: 'Bash', command: 'make' })
    await $.turn.start({ text: 'scan', turnId: 'sub-1', agentId: 'agent-1' } as never)
    repo.sizes = { ...repo.sizes, 'new.ts': 3 }
    await $.turn.complete({ ...done('sub-1'), agentId: 'agent-1' } as never)
    await $.turn.complete(done('t1'))
    await clock.advance(100)
    await shows(ui, '1 command · 1 file changed')
    await ui.unmount()
  })

  test('git is not asked while the pane is closed', async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    const repo = repository(on)
    repo.hasPane = false
    await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
    await $.turn.start({ text: 'go', turnId: 't1' })
    await clock.advance(100)
    await $.turn.complete(done('t1'))
    await clock.advance(100)
    expect(repo.asked).toEqual([])
  })
})
