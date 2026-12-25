import { LOOKING_COMMANDS } from './mascot'
import { commandPart, isInfoOnly, splitShellLine } from './progress'

/** Commands that only set the scene for the real one: their exit says nothing worth tracking. */
const SETUP_COMMANDS: ReadonlySet<string> = new Set([
  'cd', 'echo', 'export', 'set', 'source', '.', 'true', 'false', 'sleep', 'pwd', 'mkdir', 'test', '[', '[[', 'exit', 'wait',
])
/** Checkers known by name alone: a passing `vitest` covers an earlier `npx vitest run a.test.ts`. */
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

/** `name` with everything after it reduced to a fingerprint: only the same command matches. */
const exactly = (name: string, text: string): string => `${name}#${fingerprint(text)}`

/**
 * What one command of a shell line checks: `npm test`, `tsc`. Known tools are named by what they
 * do, whatever their other arguments; any other command only matches itself.
 */
const checkOf = (part: string): string | undefined => {
  const command = commandPart(part).replace(REDIRECT, '').replace(CLOSING_PARENS, '').replace(LAUNCHER, '').replace(PYTHON_MODULE, '')
  const [path = '', ...args] = command.match(WORD) ?? []
  const program = path.split('/').pop() ?? ''
  if (program === '' || SETUP_COMMANDS.has(program)) return undefined
  if (CHECKERS.has(program)) return program
  const depth = SUBCOMMAND_DEPTH.get(program)
  if (depth === undefined) return exactly(program, args.join(' '))

  const verbs: string[] = []
  const targets: string[] = []
  for (let i = 0; i < args.length && verbs.length < depth; i += 1) {
    const word = args[i] ?? ''
    // `npm run test` and `npm test` are the same script.
    if (word === 'run' && verbs.length === 0 && depth === 1) continue
    if (VALUE_OPTIONS.has(word)) targets.push(word, args[++i] ?? '')
    // `make TOKEN=x deploy`: a setting, not the verb, and its value is not kept as text.
    else if (word.includes('=')) targets.push(word)
    else if (word.startsWith('-')) continue
    else verbs.push(word)
  }
  const name = [program, ...verbs].join(' ')
  return targets.length === 0 ? name : exactly(name, targets.join(' '))
}

/**
 * The commands whose failure fails the line, and which all passed when it passes: nothing after
 * them but `&&`, and not piped onward (`npm test | tail`, `npm test; echo done` and `npm test &`
 * exit 0 anyway). Asking a tool for its version or help checks nothing.
 */
const decisiveParts = (command: string): readonly string[] => {
  const { parts, separators } = splitShellLine(command)
  const lastBreak = separators.reduce((last, separator, index) => (separator === '&&' || separator === '|' ? last : index), -1)
  return parts.filter((part, index) => index > lastBreak && separators[index] !== '|' && !isInfoOnly(commandPart(part)))
}

const checksIn = (command: string, parts: readonly string[]): readonly string[] =>
  COMPOUND.test(command) ? [exactly('script', command.trim())] : [...new Set(parts.flatMap(part => checkOf(part) ?? []))]

/** Everything a failed shell line may have failed at, each once; a search that found nothing is no failure. */
export const checksOf = (command: string): readonly string[] =>
  checksIn(command, decisiveParts(command).filter(part => !isLookOnly(part)))

/**
 * Whether a passing command shows the earlier failure is fixed: it ran everything the failed line
 * may have failed at. An unrelated success (`ls` after a failed `npm test`) proves nothing.
 */
export const provesFixed = (failedChecks: readonly string[], passedCommand: string): boolean => {
  if (failedChecks.length === 0) return false
  const proven = checksIn(passedCommand, decisiveParts(passedCommand))
  return failedChecks.every(check => proven.includes(check))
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
