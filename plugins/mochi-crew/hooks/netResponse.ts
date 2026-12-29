import type { HttpRequest, ParsedCommand } from './netParse'

/** What a command's output says about one of its requests. Anything it does not say stays empty. */
export type HttpReply = {
  /** Every status the output shows for it, in order: several for a request in a loop. */
  readonly statuses: readonly number[]
  readonly headers: readonly string[]
  /** The response body; null when the output does not hold it as it came. */
  readonly body: string | null
}

const NOTHING: HttpReply = { statuses: [], headers: [], body: null }

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** curl's `-w` text as a pattern's source whose first group is the status; null when it prints none. */
const writeOutSource = (writeOut: string): string | null => {
  if (!/%\{(?:http_code|response_code)\}/.test(writeOut)) return null
  let hasStatus = false
  return writeOut.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r').trim()
    .split(/(%\{\w+\}|\$\{?\w+\}?)/)
    .map(piece => {
      if (/^%\{(?:http_code|response_code)\}$/.test(piece) && !hasStatus) {
        hasStatus = true
        return '(?<!\\d)(\\d{3})(?!\\d)'
      }
      return /^(?:%\{|\$)/.test(piece) ? '[^\\n]{0,300}?' : escaped(piece)
    })
    .join('')
}

const writeOutPattern = (writeOut: string): RegExp | null => {
  const source = writeOutSource(writeOut)
  return source === null ? null : new RegExp(source, 'g')
}

/**
 * What `-w` printed after a response: the status, and the body before it. It is looked for from the
 * end, as a body can hold numbers of its own. The body is null when `-w` starts with another
 * variable, since nothing then says where the body stops.
 */
const printedAfter = (writeOut: string, output: string): { readonly status: number; readonly body: string | null } | null => {
  const source = writeOutSource(writeOut)
  const match = source === null ? null : new RegExp(`^([\\s\\S]*)${source}\\s*$`).exec(output)
  return match === null ? null : { status: Number(match[2]), body: /^\s*(?:\\[nrt])*\s*(?:%\{(?!http_code|response_code)|\$)/.test(writeOut) ? null : match[1] ?? '' }
}

/** A printed `HTTP/1.1 200 OK` block, the last one after redirects, and what follows it. */
const splitHeaders = (output: string): { readonly status: number; readonly headers: readonly string[]; readonly body: string } | null => {
  let rest = output
  let found: { status: number; headers: readonly string[]; body: string } | null = null
  for (;;) {
    const start = /^HTTP\/[\d.]+ (\d{3})[^\n]*\n/.exec(rest)
    if (start === null) return found
    const end = /\r?\n\r?\n/.exec(rest)
    const block = end === null ? rest : rest.slice(0, end.index)
    rest = end === null ? '' : rest.slice(end.index + end[0].length)
    found = { status: Number(start[1]), headers: block.split(/\r?\n/).slice(1).filter(line => line !== ''), body: rest }
  }
}

/** Whether the body goes somewhere other than the output, leaving only what `-w` prints. */
const isBodyElsewhere = ({ outFile }: HttpRequest): boolean => outFile !== null && outFile !== '-'

const readOne = (request: HttpRequest, output: string): HttpReply => {
  if (isBodyElsewhere(request)) {
    const pattern = request.writeOut === null ? null : writeOutPattern(request.writeOut)
    const statuses = pattern === null ? [] : [...output.matchAll(pattern)].map(match => Number(match[1]))
    // Two answers for one request mean the pattern caught something else.
    return { ...NOTHING, statuses: request.isLoop || statuses.length === 1 ? statuses : [] }
  }
  if (request.isLoop) return NOTHING
  const printed = request.writeOut === null ? null : printedAfter(request.writeOut, output)
  if (printed !== null && printed.body === null) return { ...NOTHING, statuses: [printed.status] }
  const text = printed?.body ?? output
  const split = request.hasHeadersInOutput ? splitHeaders(text) : null
  const status = split?.status ?? printed?.status
  return { statuses: status === undefined ? [] : [status], headers: split?.headers ?? [], body: split?.body ?? text }
}

/** Text in curl's `-w` that no other command is likely to print: `status=`, `HTTP `. */
const isDistinct = (writeOut: string): boolean => /[A-Za-z]{3}|[=:]/.test(writeOut.replace(/%\{\w+\}|\\[nrt]|\$\{?\w+\}?/g, ''))

/** A bare code stands alone at the end of a line, and is one a server or curl can give. */
const BARE_CODE = /(?<![\d.:,-])(000|[1-5]\d\d)[ \t]*(?=\r?\n|$)/g

/**
 * The statuses in the output of a command that prints other things too. Curl prints one per
 * request, so codes are taken only when there are exactly as many as requests asking for them the
 * same way. A loop's count is not known, so it needs text of its own around the code.
 */
const countedStatuses = (requests: readonly HttpRequest[], output: string): readonly (readonly number[])[] => {
  const found: (readonly number[])[] = requests.map(() => [])
  const groups = new Map<string, number[]>()
  requests.forEach(({ writeOut, isCaptured }, index) => {
    if (writeOut === null || isCaptured || writeOutPattern(writeOut) === null) return
    const key = isDistinct(writeOut) ? writeOut : ''
    groups.set(key, [...(groups.get(key) ?? []), index])
  })
  let rest = output
  // Distinct texts first, and taken out, so `HTTP 200` is not read again as a bare 200.
  for (const [writeOut, indexes] of [...groups].sort(([a], [b]) => b.length - a.length)) {
    const pattern = writeOut === '' ? BARE_CODE : writeOutPattern(writeOut)
    if (pattern === null) continue
    const codes = [...rest.matchAll(pattern)].map(match => Number(match[1]))
    rest = rest.replace(pattern, '')
    const hasLoop = indexes.some(index => requests[index]?.isLoop === true)
    // Requests started with `&` print as they finish, so which code is whose cannot be told.
    if (indexes.length > 1 && indexes.some(index => requests[index]?.isBackground === true)) continue
    const [only] = indexes
    if (hasLoop) {
      if (indexes.length === 1 && only !== undefined && writeOut !== '') found[only] = codes
    } else if (codes.length === indexes.length) {
      indexes.forEach((index, at) => { found[index] = codes.slice(at, at + 1) })
    }
  }
  return found
}

/**
 * Matches a command's output to its requests. A status is only taken from where curl was asked to
 * print it: a guess would be worse than none.
 */
export const readReplies = ({ requests, isOutputOwn }: ParsedCommand, output: string): readonly HttpReply[] => {
  const [first] = requests
  if (requests.length === 1 && first !== undefined && isOutputOwn && !first.isCaptured) return [readOne(first, output)]
  return countedStatuses(requests, output).map(statuses => ({ ...NOTHING, statuses }))
}
