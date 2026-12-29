import { splitShellLine } from './progress'

/** Only this much of a command is read, so a huge one never slows the call it belongs to. */
const MAX_COMMAND = 32 * 1024
/** Substitutions inside substitutions, followed this deep. */
const MAX_DEPTH = 4

/** One simple command: its words with quotes removed and known variables filled in. */
export type ShellPart = {
  readonly words: readonly string[]
  /** The heredoc fed to it, if any. */
  readonly stdin?: string
  /** It may run more than once. */
  readonly isLoop: boolean
  /** Its output goes to another command or a variable, so the tool's output does not show it as it was. */
  readonly isCaptured: boolean
  /** Captured by a pipe alone: what comes out of the pipe is still the tool's output. */
  readonly isPiped?: boolean
  /** Started with `&`: it may print after what follows it. */
  readonly isBackground?: boolean
}

type Vars = Map<string, string>

/** Stands before a quoted word that starts with `<` or `>`, which is text and not a redirect. */
export const QUOTED = '\u0001'

const HEREDOC = /(?<!<)<<(?!<)-?[ \t]*(["']?)([A-Za-z_]\w*)\1/g

/** Stands where a heredoc was named, with its number, so its body finds its way back at any depth. */
const DOC_MARK = /<<\u0002(\d+)/

/** Takes heredoc bodies out of the text: they are data, not commands. */
const withoutHeredocs = (text: string): { readonly text: string; readonly docs: readonly string[] } => {
  const kept: string[] = []
  const docs: string[] = []
  const lines = text.split('\n')
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? ''
    const first = docs.length
    let named = 0
    kept.push(line.replace(HEREDOC, () => `<<\u0002${first + named++}`))
    for (const [, , tag = ''] of line.matchAll(HEREDOC)) {
      const body: string[] = []
      while (at + 1 < lines.length && (lines[at + 1] ?? '').trim() !== tag) body.push(lines[++at] ?? '')
      at += 1
      docs.push(body.join('\n'))
    }
  }
  return { text: kept.join('\n'), docs }
}

/** Takes `$( … )` out, single-quoted ones aside: each runs as a command line of its own. */
const withoutSubstitutions = (text: string): { readonly text: string; readonly inner: readonly string[] } => {
  const inner: string[] = []
  let out = ''
  let isSingle = false
  let isDouble = false
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] ?? ''
    if (char === '\\' && !isSingle) {
      out += char + (text[++at] ?? '')
      continue
    }
    // A comment's quotes and substitutions mean nothing.
    if (char === '#' && !isSingle && !isDouble && (out === '' || /\s$/.test(out))) {
      const end = text.indexOf('\n', at)
      at = (end < 0 ? text.length : end) - 1
      continue
    }
    if (char === "'" && !isDouble) isSingle = !isSingle
    if (char === '"' && !isSingle) isDouble = !isDouble
    if (isSingle || char !== '$' || text[at + 1] !== '(' || text[at + 2] === '(') {
      out += char
      continue
    }
    let depth = 1
    let end = at + 2
    let quote = ''
    for (; end < text.length && depth > 0; end += 1) {
      const next = text[end] ?? ''
      if (next === '\\' && quote !== "'") end += 1
      else if (quote !== '') quote = next === quote ? '' : quote
      else if (next === '"' || next === "'") quote = next
      else if (next === '(') depth += 1
      else if (next === ')') depth -= 1
    }
    inner.push(text.slice(at + 2, depth === 0 ? end - 1 : end))
    out += '$(…)'
    at = end - 1
  }
  return { text: out, inner }
}

/** The words of one command. A variable set earlier in the line is filled in; any other stays as written. */
export const shellWords = (text: string, vars: ReadonlyMap<string, string>): readonly string[] => {
  const words: string[] = []
  let word = ''
  let isOpen = false
  let quote = ''
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] ?? ''
    if (char === '\\' && quote !== "'") {
      const next = text[++at] ?? ''
      if (next === '\n') continue
      // In double quotes a backslash only escapes these; elsewhere it stays.
      if (word === '' && /[<>]/.test(next)) word = QUOTED
      word += quote === '"' && !'"\\$`'.includes(next) ? `\\${next}` : next
      isOpen = true
    } else if (quote !== '' && char === quote) {
      quote = ''
    } else if (quote === '' && (char === '"' || char === "'")) {
      quote = char
      isOpen = true
    } else if (char === '$' && quote !== "'") {
      const name = /^\$(?:\{(\w+)\}|(\w+))/.exec(text.slice(at, at + 80))
      const value = name === null ? undefined : vars.get(name[1] ?? name[2] ?? '')
      word += value ?? name?.[0] ?? char
      at += (name?.[0].length ?? 1) - 1
      isOpen = true
    } else if (quote === '' && /\s/.test(char)) {
      if (isOpen) words.push(word)
      word = ''
      isOpen = false
    } else {
      if (word === '' && quote !== '' && /[<>]/.test(char)) word = QUOTED
      word += char
      isOpen = true
    }
  }
  if (isOpen) words.push(word)
  return words
}

const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/
/** Words that lead into a command without being one. */
const LEADERS: ReadonlySet<string> = new Set(['while', 'until', 'do', 'then', 'else', 'if', 'elif', 'time', '!', '{', '(', 'command', 'exec', 'sudo', 'env', 'nohup', 'export', 'local'])

/** What opens a function on its own line: `show(){ curl …; }`. */
const FUNCTION_START = /^[\w-]+\(\)\{?$/

/** A command without the parentheses of a subshell around it: `(curl x)`, `cd y && (curl x)`. */
const withoutGroup = (part: string): string => {
  const isGroup: boolean[] = []
  let out = ''
  let quote = ''
  for (let at = 0; at < part.length; at += 1) {
    const char = part[at] ?? ''
    if (char === '\\' && quote !== "'") {
      out += char + (part[++at] ?? '')
      continue
    }
    if (quote !== '') quote = char === quote ? '' : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === '(') {
      isGroup.push(out.trim() === '' || /\s$/.test(out))
      if (isGroup.at(-1) === true) {
        out += ' '
        continue
      }
    } else if (char === ')' && isGroup.pop() !== false) {
      out += ' '
      continue
    }
    out += char
  }
  return out
}

/** What a line's `&` puts in the background with it, when it stands after a whole group or loop. */
const GROUP_END = /^\s*(?:\}|done\b|fi\b)|\)\s*$/

type Around = { readonly docs: readonly string[]; readonly vars: Vars; readonly isLoop: boolean; readonly isCaptured: boolean; readonly isKept: boolean; readonly depth: number }

const readLine = (text: string, { docs, vars, isLoop: isLoopAround, isCaptured: isCapturedAround, isKept, depth }: Around): readonly ShellPart[] => {
  const { text: flat, inner } = withoutSubstitutions(text)
  const { parts, separators } = splitShellLine(flat)
  let found: ShellPart[] = []
  let loops = 0
  let nested = 0
  parts.forEach((part, index) => {
    const mark = DOC_MARK.exec(part)
    const stdin = mark === null ? undefined : docs[Number(mark[1])]
    const words = [...shellWords(withoutGroup(part), vars)]
    if (/^(?:for|while|until)$/.test(words[0] ?? '')) loops += 1
    const isLoop = isLoopAround || loops > 0
    const innerCount = part.split('$(…)').length - 1
    // `echo "$(curl …)"` prints what it holds; anywhere else a substitution's output is kept back.
    const isEcho = /^\s*(?:(?:do|then|else)\s+)?(?:echo|printf)\s/.test(part)
    const isPrinted = isEcho && separators[index] !== '|'
    for (const line of inner.slice(nested, nested + innerCount)) {
      if (depth < MAX_DEPTH) found.push(...readLine(line, { docs, vars, isLoop, isCaptured: isCapturedAround || !isPrinted, isKept: isKept || !isEcho, depth: depth + 1 }))
    }
    nested += innerCount
    if (words[0] === 'done') loops = Math.max(0, loops - 1)
    while (words.length > 0) {
      const set = ASSIGNMENT.exec(words[0] ?? '')
      if (set !== null) {
        // A value a loop changes, or one not known here, is not filled in.
        if (isLoop || (set[2] ?? '').includes('$')) vars.delete(set[1] ?? '')
        else vars.set(set[1] ?? '', set[2] ?? '')
      } else if (words[0] === 'timeout' || words[0] === 'gtimeout') {
        words.shift()
        while (words[0]?.startsWith('-')) words.shift()
        // Its time limit goes with it, in the shift below.
      } else if (!LEADERS.has(words[0] ?? '') && !FUNCTION_START.test(words[0] ?? '')) break
      words.shift()
    }
    if (words[0] === 'for') vars.delete(words[1] ?? '')
    const isBackground = separators[index] === '&'
    if (words.length > 0) {
      const isCaptured = isCapturedAround || separators[index] === '|'
      found.push({ words, isLoop, isCaptured, ...(isCaptured && !isKept ? { isPiped: true } : {}), ...(stdin === undefined ? {} : { stdin }), ...(isBackground ? { isBackground } : {}) })
    }
    if (isBackground && GROUP_END.test(part)) found = found.map(earlier => ({ ...earlier, isBackground }))
  })
  return found
}

/** The simple commands of a shell line in the order they stand, substitutions included; nothing is run. */
export const shellParts = (command: string): readonly ShellPart[] => {
  const { text, docs } = withoutHeredocs(command.slice(0, MAX_COMMAND))
  return readLine(text, { docs, vars: new Map(), isLoop: false, isCaptured: false, isKept: false, depth: 0 })
}
