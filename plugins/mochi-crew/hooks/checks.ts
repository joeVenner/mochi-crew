import { commandPart, splitShellLine } from './progress'

/** Commands that only set the scene for the real one: their exit says nothing worth tracking. */
const SETUP_COMMANDS: ReadonlySet<string> = new Set(['cd', 'echo', 'export', 'set', 'source', '.', 'true', 'sleep', 'pwd', 'mkdir'])
/** Launchers that run the tool named after them: `npx vitest` is a vitest run. */
const LAUNCHERS: ReadonlySet<string> = new Set(['npx', 'bunx', 'time', 'env'])
/** Tools whose first argument says what they do: `git push` is not `git commit`. */
const SUBCOMMAND_TOOLS: ReadonlySet<string> = new Set([
  'npm', 'pnpm', 'yarn', 'bun', 'cargo', 'go', 'git', 'gh', 'make', 'docker', 'kubectl', 'terraform', 'mvn', 'gradle', 'gradlew',
  'dotnet', 'mix', 'claude', 'uv', 'poetry', 'python', 'python3', 'node', 'bash', 'sh', 'zsh', 'ruby', 'deno', 'tsx',
])
// `python3 -m pytest` runs pytest, whichever Python launches it.
const PYTHON_MODULE = /^python3? -m (?=\S)/

/** What one command of a shell line checks, without its flags and other arguments: `npm test`, `tsc`. */
const checkOf = (part: string): string | undefined => {
  const words = commandPart(part).replace(PYTHON_MODULE, '').split(' ').filter(word => word !== '')
  const start = words.findIndex(word => !LAUNCHERS.has(word) && !word.startsWith('-'))
  const program = words[start]?.split('/').pop()
  if (program === undefined || program === '' || SETUP_COMMANDS.has(program)) return undefined
  if (!SUBCOMMAND_TOOLS.has(program)) return program
  // `npm run test` and `npm test` are the same script.
  const verb = words.slice(start + 1).find(word => !word.startsWith('-') && word !== 'run')
  return verb === undefined ? program : `${program} ${verb}`
}

/** Everything a failed shell line may have failed at, each once. */
export const checksOf = (command: string): readonly string[] =>
  [...new Set(splitShellLine(command).parts.flatMap(part => checkOf(part) ?? []))]

/**
 * What a passing exit of this shell line proves passed. Only a command with nothing but `&&`
 * after it counts, as for test runs: `npm test | tail` and `npm test; echo done` exit 0 anyway.
 */
const provenChecks = (command: string): readonly string[] => {
  const { parts, separators } = splitShellLine(command)
  return parts.flatMap((part, index) =>
    separators.slice(index).every(separator => separator === '&&') ? checkOf(part) ?? [] : [])
}

/**
 * Whether a passing command shows the earlier failure is fixed: it ran everything the failed line
 * ran. An unrelated success (`ls` after a failed `npm test`) proves nothing.
 */
export const provesFixed = (failedChecks: readonly string[], passedCommand: string): boolean => {
  if (failedChecks.length === 0) return false
  const proven = provenChecks(passedCommand)
  return failedChecks.every(check => proven.includes(check))
}
