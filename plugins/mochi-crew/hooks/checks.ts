import { LOOKING_COMMANDS } from './mascot'
import { commandPart, isInfoOnly, isTestRunner, splitShellLine, withoutTail } from './progress'

/** Commands that only set the scene for the real one: their exit says nothing worth tracking. */
const SETUP_COMMANDS: ReadonlySet<string> = new Set([
  'cd', 'echo', 'export', 'set', 'source', '.', 'true', 'false', 'sleep', 'pwd', 'mkdir', 'test', '[', '[[', 'exit', 'wait',
])
/** Checkers with no subcommand to tell apart: `npx vitest run a.test.ts` is vitest on one file. */
const CHECKERS: ReadonlySet<string> = new Set([
  'tsc', 'vitest', 'jest', 'pytest', 'eslint', 'prettier', 'biome', 'oxlint', 'ruff', 'mypy', 'pyright', 'rspec', 'phpunit', 'ctest',
])
/** Tools whose next words say what they do, and how many of them it takes: `git push`, `gh pr create`. */
const SUBCOMMAND_DEPTH: ReadonlyMap<string, number> = new Map([
  ...['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'go', 'git', 'make', 'terraform', 'mvn', 'gradle', 'gradlew', 'dotnet', 'mix'].map(tool => [tool, 1] as const),
  ...['gh', 'claude', 'docker', 'kubectl'].map(tool => [tool, 2] as const),
])
/** Options before the subcommand that take a value; it says where the tool acts, so it is kept. */
const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-C', '-c', '-f', '-F', '-w', '-p', '-n', '-R', '-H', '--prefix', '--file', '--filter', '--workspace', 'workspace', '--cwd', '--dir',
  '--project', '--manifest-path', '--namespace', '--context', '--repo', '--git-dir', '--work-tree', '--host',
])
/** Launchers that run the tool named after them: `npx vitest` is a vitest run. */
const LAUNCHER = /^(?:(?:npx|bunx|time|env)(?: -\S+)*|uv run|poetry run|pnpm exec|npm exec|yarn exec|bundle exec)(?: --)? (?=\S)/
// `python3 -m pytest` runs pytest, whichever Python launches it.
const PYTHON_MODULE = /^python3? -m (?=\S)/
// Where a command's output goes says nothing about what it checks.
const REDIRECT = /\s*(?:\d|&)?>>?\s*(?:&\d|[^\s>&]+)/g
const CLOSING_PARENS = /\s*\)+$/
// One shell word, its quoted stretches whole; an unclosed quote stands alone.
const WORD = /(?:[^\s"']|"(?:\\.|[^"\\])*"|'[^']*'|["'])+/g
// Loops, conditions, groups and heredocs do not split into commands that stand on their own.
const COMPOUND = /<<|(?:^|[;\n&|(])[ \t]*(?:(?:for|while|until|if|case|select|function)\s|\{\s)/

/** A short stand-in for a command, for telling it from others without keeping its text (it may hold a secret). */
const fingerprint = (text: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(36)
}

/** Options whose value only describes the work, so a reworded retry is still a retry. */
const WORDING_OPTIONS: ReadonlySet<string> = new Set(['-m', '--message', '--title', '--body'])

/** `name` for one exact set of arguments: only the same ones match. */
const exactly = (name: string, args: string): string => `${name}#${fingerprint(args)}`

/** What a known tool was pointed at (files, packages, a filter), without the flags that don't narrow it. */
const targetsOf = (args: readonly string[]): readonly string[] =>
  args.filter((word, index) => {
    if (WORDING_OPTIONS.has(args[index - 1] ?? '')) return false
    return word.startsWith('-') ? VALUE_OPTIONS.has(word.split('=')[0] ?? '') && word.includes('=') : word !== 'run'
  })

const aimed = (name: string, targets: readonly string[]): string => (targets.length === 0 ? name : exactly(name, targets.join(' ')))

/**
 * What one command of a shell line checks: `npm test`, `tsc`, with a fingerprint of what it was
 * pointed at (`pytest#1x2y`). Any command not known here only matches itself.
 */
const checkOf = (part: string): string | undefined => {
  const command = commandPart(part).replace(REDIRECT, '').replace(CLOSING_PARENS, '').replace(LAUNCHER, '').replace(PYTHON_MODULE, '')
  const [path = '', ...args] = command.match(WORD) ?? []
  const program = path.split('/').pop() ?? ''
  if (program === '' || SETUP_COMMANDS.has(program)) return undefined
  if (CHECKERS.has(program)) return aimed(program, args.filter(word => word !== 'run' && !word.startsWith('-')))
  const depth = SUBCOMMAND_DEPTH.get(program)
  if (depth === undefined) return exactly(program, args.join(' '))

  const verbs: string[] = []
  const settings: string[] = []
  let used = 0
  for (; used < args.length && verbs.length < depth; used += 1) {
    const word = args[used] ?? ''
    // `npm run test` and `npm test` are the same script.
    if (word === 'run' && verbs.length === 0 && depth === 1) continue
    if (VALUE_OPTIONS.has(word)) settings.push(word, args[++used] ?? '')
    // `make TOKEN=x deploy`: a setting, not the verb, and its value is not kept as text.
    else if (word.includes('=')) settings.push(word)
    else if (word.startsWith('-')) continue
    else verbs.push(word)
  }
  const place = settings.length === 0 ? '' : `~${fingerprint(settings.join(' '))}`
  return aimed([program, ...verbs].join(' ') + place, targetsOf(args.slice(used)))
}

/** Whether a command only asks about a tool. `-h` is a host to many tools, so there it counts only at the end. */
const isQuestion = (part: string): boolean => {
  const command = commandPart(part)
  const program = command.replace(LAUNCHER, '').replace(PYTHON_MODULE, '').split(' ')[0]?.split('/').pop() ?? ''
  if (CHECKERS.has(program) || isTestRunner(command)) return isInfoOnly(command)
  return /\s(?:--help|--version|-h|-V)$|\s--dry-run(?=[\s=]|$)/.test(command)
}

/** One command of a line that decides its exit code, and the folder the line moved to first. */
type DecisivePart = { readonly part: string; readonly folder: string | undefined }

/**
 * The commands whose failure fails the line, and which all passed when it passes: nothing after
 * them but `&&`, and not piped onward (`npm test | tail`, `npm test; echo done` and `npm test &`
 * exit 0 anyway). Asking a tool for its version or help checks nothing.
 */
const decisiveParts = (command: string): readonly DecisivePart[] => {
  const { parts, separators } = splitShellLine(withoutTail(command))
  const lastBreak = separators.reduce((last, separator, index) => (separator === '&&' || separator === '|' ? last : index), -1)
  let folder: string | undefined
  const placed = parts.map((part): DecisivePart => {
    const moved = /^cd (.+)$/.exec(commandPart(part).replace(CLOSING_PARENS, ''))
    if (moved !== null) folder = moved[1]
    return { part, folder }
  })
  return placed.filter(({ part }, index) => index > lastBreak && separators[index] !== '|' && !isQuestion(part))
}

const checksIn = (command: string, parts: readonly DecisivePart[]): readonly string[] => {
  if (COMPOUND.test(command)) return [exactly('script', command.trim())]
  return [...new Set(parts.flatMap(({ part, folder }) => {
    const check = checkOf(part)
    return check === undefined ? [] : [folder === undefined ? check : `${check}@${fingerprint(folder)}`]
  }))]
}

const partsOfCheck = (check: string): { name: string; target: string | undefined; folder: string | undefined } => {
  const [rest = '', folder] = check.split(/@(?=\w+$)/)
  const [name = '', target] = rest.split(/#(?=\w+$)/)
  return { name, target, folder }
}

/**
 * Whether `ran` covers `failed`: the same thing on the same target, or on everything (`pytest`
 * after `pytest a.py`). A line that names no folder runs wherever the shell already is.
 */
const covers = (ran: string, failed: string): boolean => {
  const [a, b] = [partsOfCheck(ran), partsOfCheck(failed)]
  return a.name === b.name && (a.target === undefined || a.target === b.target) &&
    (a.folder === undefined || b.folder === undefined || a.folder === b.folder)
}

/** Everything a failed shell line may have failed at, each once; a search that found nothing is no failure. */
export const checksOf = (command: string): readonly string[] =>
  checksIn(command, decisiveParts(command).filter(({ part }) => !isLookOnly(part)))

/** Whether two failures are at the same thing, one perhaps on fewer targets. */
export const isSameFailure = (some: readonly string[], others: readonly string[]): boolean =>
  some.some(a => others.some(b => covers(a, b) || covers(b, a)))

/**
 * Whether a passing command shows the earlier failure is fixed: it ran everything the failed line
 * may have failed at. An unrelated success (`ls` after a failed `npm test`) proves nothing.
 */
export const provesFixed = (failedChecks: readonly string[], passedCommand: string): boolean => {
  if (failedChecks.length === 0) return false
  const proven = checksIn(passedCommand, decisiveParts(passedCommand))
  return failedChecks.every(check => proven.some(ran => covers(ran, check)))
}

// Output sent nowhere or to another stream writes no file.
const HARMLESS_REDIRECT = /\d?>&\d|(?:\d|&)?>\s*\/dev\/null/g

// `find` and `fd` can delete, or run anything on what they find.
const FIND_ACTION = /\s-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)\b|\bfd\b.*\s(?:-[a-zA-Z]*[xX]|--exec(?:-batch)?)(?=[\s=]|$)/

// Flags that make a reading command write a file or run a program: `git diff --output=x`, `rg --pre x`, `tree -o x`.
const WRITING_FLAG = /\s--(?:output|pre|ext-diff|textconv|open-files-in-pager)\b|\btree\b.*\s-o/

/**
 * Whether a shell line can only look: every command in it reads, and nothing is written, run or
 * substituted. When unsure it says no, which only costs a refresh.
 */
export const isLookOnly = (command: string): boolean => {
  const line = command.replace(HARMLESS_REDIRECT, '')
  if (/[>`]|\$\(|<\(/.test(line) || FIND_ACTION.test(line) || WRITING_FLAG.test(line)) return false
  return splitShellLine(line).parts.map(commandPart).every(part => part === '' || part === 'cd' || part.startsWith('cd ') || LOOKING_COMMANDS.test(part))
}
