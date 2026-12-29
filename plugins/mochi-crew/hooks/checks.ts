import { LOOKING_COMMANDS } from './mascot'
import { commandPart, commandsOf, isInfoOnly, isTestRunner, splitShellLine } from './progress'

/** Commands that only set the scene for the real one: their exit says nothing worth tracking. */
const SETUP_COMMANDS: ReadonlySet<string> = new Set([
  'cd', 'echo', 'export', 'set', 'source', '.', 'true', 'false', 'sleep', 'pwd', 'mkdir', 'test', '[', '[[', 'exit', 'wait',
])
/** Checkers with no subcommand to tell apart: `npx vitest run a.test.ts` is vitest on one file. */
const CHECKERS: ReadonlySet<string> = new Set([
  'tsc', 'vitest', 'jest', 'pytest', 'eslint', 'prettier', 'oxlint', 'mypy', 'pyright', 'rspec', 'phpunit', 'ctest',
])
/** Tools whose next words say what they do, and how many of them it takes: `git push`, `gh pr create`. */
const SUBCOMMAND_DEPTH: ReadonlyMap<string, number> = new Map([
  ...['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'go', 'git', 'make', 'terraform', 'mvn', 'gradle', 'gradlew', 'dotnet', 'mix', 'ruff', 'biome'].map(tool => [tool, 1] as const),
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

/** Actions whose arguments only word or address them: a retry with a new message is still the retry. */
const UNTARGETED_ACTIONS: ReadonlySet<string> = new Set(['git push', 'git commit', 'gh pr create'])
/** Options that always take a value, one that changes how a run is shown, never what it covers. */
const STYLE_OPTIONS: ReadonlySet<string> = new Set(['--reporter', '--tb'])
/**
 * Options that are neutral only with a count or a mode: `-n 4` is pytest's workers but `-n staging`
 * a kubectl namespace, and the word after eslint's bare `--color` is a file.
 */
const COUNT_OPTIONS: ReadonlySet<string> = new Set(['-n', '-j', '--maxfail', '--color', '--max-warnings'])
const COUNT_OR_MODE = /^(?:\d+|auto|always|never)$/

/** Whether an option with this value leaves what a run covers alone; any option not known here may narrow it. */
const isNeutral = (option: string, value: string): boolean =>
  STYLE_OPTIONS.has(option) || (COUNT_OPTIONS.has(option) && COUNT_OR_MODE.test(value))

/** The word for "everything here"; to Go, `.` is one package. */
const EVERYTHING = /^\.\/?$/
const GO_EVERYTHING = './...'

// The parts of a check are joined with a tab, which no word of a cleaned command holds.
/** `name` for one exact set of arguments: only the same ones match. */
const exactly = (name: string, args: string): string => `${name}\t#${fingerprint(args)}`

/**
 * What a known tool was pointed at; nothing means everything. When unsure a word counts: a missed
 * fix only leaves the bug to go stale, while a false one pays for work not done.
 */
const targetsOf = (program: string, args: readonly string[]): readonly string[] =>
  args.filter((word, index) => {
    if (word === 'run' || (program === 'go' ? word === GO_EVERYTHING : EVERYTHING.test(word))) return false
    const equals = word.indexOf('=')
    if (word.startsWith('-')) return equals > 0 && !isNeutral(word.slice(0, equals), word.slice(equals + 1))
    return !isNeutral(args[index - 1] ?? '', word)
  })

const aimed = (name: string, targets: readonly string[]): string => (targets.length === 0 ? name : exactly(name, targets.join(' ')))

/** A command without what surrounds it: redirects, closing parentheses, launchers. */
const bareCommand = (part: string): string =>
  commandPart(part).replace(REDIRECT, '').replace(CLOSING_PARENS, '').replace(LAUNCHER, '').replace(PYTHON_MODULE, '')

const wordsOf = (command: string): readonly string[] => command.match(WORD) ?? []

/**
 * What one command of a shell line checks: `npm test`, `tsc`, with a fingerprint of what it was
 * pointed at. Any command not known here only matches itself.
 */
const checkOf = (part: string): string | undefined => {
  const [path = '', ...args] = wordsOf(bareCommand(part))
  const program = path.split('/').pop() ?? ''
  if (program === '' || SETUP_COMMANDS.has(program)) return undefined
  if (CHECKERS.has(program)) return aimed(program, targetsOf(program, args))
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
  const action = [program, ...verbs].join(' ')
  return aimed(action + place, UNTARGETED_ACTIONS.has(action) ? [] : targetsOf(program, args.slice(used)))
}

/** Whether a command only asks about a tool. `-h` is a host to many tools, so there it counts only at the end. */
const isQuestion = (part: string): boolean => {
  const command = wordsOf(bareCommand(part)).join(' ')
  const program = command.split(' ')[0]?.split('/').pop() ?? ''
  if (CHECKERS.has(program) || isTestRunner(command)) return isInfoOnly(command)
  return /\s(?:--help|--version|-h|-V)$|\s--dry-run(?=[\s=]|$)/.test(command)
}

/**
 * The folder a `cd` names, as fingerprints: how it is spelled (absolute, relative, or depending on
 * where the shell is), the whole, and its last segment.
 */
const folderMark = (spelled: string): string => {
  const plain = spelled.replace(/["']/g, '').replace(/^(?:\.\/)+/, '')
  const name = plain.length > 1 && plain.endsWith('/') ? plain.slice(0, -1) : plain
  const kind = name.startsWith('/') ? 'a' : /^[~-]|\$|^\.\.(?:\/|$)/.test(name) ? 'u' : 'r'
  return `@${kind}.${fingerprint(name)}.${fingerprint(name.split('/').pop() ?? '')}`
}

/** Whether two folders may be one: spelled the same, or in different ways with the same last segment. */
const mayBeSameFolder = (one: string | undefined, other: string | undefined): boolean => {
  // A line that names none runs wherever the shell already is.
  if (one === undefined || other === undefined || one === other) return true
  const [oneKind, , oneLast] = one.split('.')
  const [otherKind, , otherLast] = other.split('.')
  return oneKind !== otherKind && oneLast === otherLast
}

/** One command of a line that decides its exit code, and the folder the line moved to first. */
type DecisivePart = { readonly part: string; readonly folder: string | undefined }

/**
 * The commands whose failure fails the line, and which all passed when it passes: nothing after
 * them but `&&`, and not piped onward (`npm test | tail`, `npm test; echo done` and `npm test &`
 * exit 0 anyway). Asking a tool for its version or help checks nothing.
 */
const decisiveParts = (command: string): readonly DecisivePart[] => {
  const { parts, separators } = commandsOf(command)
  const lastBreak = separators.reduce((last, separator, index) => (separator === '&&' || separator === '|' ? last : index), -1)
  let folder: string | undefined
  const placed = parts.map((part): DecisivePart => {
    const moved = /^cd (.+)$/.exec(commandPart(part).replace(CLOSING_PARENS, ''))
    if (moved !== null) folder = folderMark(moved[1] ?? '')
    return { part, folder }
  })
  return placed.filter(({ part }, index) => index > lastBreak && separators[index] !== '|' && !isQuestion(part))
}

/** The name of a check that is a whole loop, condition or heredoc. */
const SCRIPT = 'script'

const checksIn = (command: string, parts: readonly DecisivePart[]): readonly string[] => {
  if (COMPOUND.test(command)) return [exactly(SCRIPT, command.trim())]
  return [...new Set(parts.flatMap(({ part, folder }) => {
    const check = checkOf(part)
    return check === undefined ? [] : [folder === undefined ? check : `${check}\t${folder}`]
  }))]
}

const partsOfCheck = (check: string): { name: string; target: string | undefined; folder: string | undefined } => {
  const [name = '', ...rest] = check.split('\t')
  return { name, target: rest.find(part => part.startsWith('#')), folder: rest.find(part => part.startsWith('@')) }
}

/**
 * Whether `ran` covers `failed`: the same thing on the same target, or on everything (`pytest`
 * after `pytest a.py`), in what may be the same folder.
 */
const covers = (ran: string, failed: string): boolean => {
  const [a, b] = [partsOfCheck(ran), partsOfCheck(failed)]
  return a.name === b.name && (a.target === undefined || a.target === b.target) &&
    mayBeSameFolder(a.folder, b.folder)
}

/** Everything a failed shell line may have failed at, each once; a search that found nothing is no failure. */
export const checksOf = (command: string): readonly string[] =>
  checksIn(command, decisiveParts(command).filter(({ part }) => !isLookOnly(part)))

/**
 * Whether a failure is worth following. A script written into the command is hardly ever run again
 * word for word, so nothing could show it fixed and its bug would only linger.
 */
export const isWorthTracking = (checks: readonly string[]): boolean => checks.some(check => partsOfCheck(check).name !== SCRIPT)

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
