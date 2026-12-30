import type { NetPlace } from '../types'
import type { ShellPart } from './netShell'
import { QUOTED, shellParts } from './netShell'
import { NAMES_TOOL, toolCall } from './netTools'

/** One HTTP request as a command spells it; nothing here comes from the network. */
export type HttpRequest = {
  readonly tool: string
  readonly method: string
  readonly url: string
  /** What the list shows in place of the path, for a tool that says a command and not an address. */
  readonly label?: string
  /** Who a tool talks to, for one that names a service and not an address. */
  readonly service?: { readonly name: string; readonly place: NetPlace }
  /** The tool's subcommand, when it tells one run of it from another. */
  readonly verb?: string
  /** Values its options show to be secret, so they are hidden wherever the call is shown. */
  readonly secrets?: readonly string[]
  /** What it prints is itself a secret, with no name beside it to tell. */
  readonly isSecretPrinted?: boolean
  readonly headers: readonly string[]
  readonly body: string | null
  /** The file the response body is written to, when it is not the output. */
  readonly outFile: string | null
  /** curl's `-w` text. */
  readonly writeOut: string | null
  /** Response headers are printed with the body. */
  readonly hasHeadersInOutput: boolean
  readonly isLoop: boolean
  readonly isCaptured: boolean
  readonly isPiped?: boolean
  readonly isBackground?: boolean
}

/** What a command requests, and whether the rest of it stays silent, so its output is the requests' own. */
export type ParsedCommand = { readonly requests: readonly HttpRequest[]; readonly isOutputOwn: boolean; readonly partCount: number }

export type Target = { readonly place: NetPlace; readonly where: string; readonly path: string }

const PRIVATE_HOST = /^(?:localhost|.+\.localhost|.+\.local|host\.docker\.internal|0\.0\.0\.0|\[::1?\]|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})$/i
const LOOPBACK = /^(?:localhost|0\.0\.0\.0|\[::1?\]|127\.)/i

/** Where a URL points: this machine or its network, outside, or unknown while a variable hides the host. */
export const targetOf = (url: string): Target => {
  const match = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)(?::([^/?#]*))?([^#]*)/i.exec(url)
  const [, scheme = 'http', host = '', port = '', path = ''] = match ?? []
  const shownPath = path === '' ? '/' : path
  if (host === '' || host.includes('$')) return { place: 'unknown', where: host || '?', path: shownPath }
  if (!PRIVATE_HOST.test(host)) return { place: 'external', where: port === '' ? host : `${host}:${port}`, path: shownPath }
  const shownPort = port === '' ? (scheme.toLowerCase() === 'https' ? '443' : '80') : port
  return { place: 'local', where: LOOPBACK.test(host) ? `local :${shownPort}` : `${host}:${shownPort}`, path: shownPath }
}

const CURL_SHORT_VALUES = 'XHdouAebcFTwmKxErYyzCQtDUP'
const CURL_LONG_VALUES: ReadonlySet<string> = new Set([
  'request', 'header', 'data', 'data-raw', 'data-binary', 'data-ascii', 'data-urlencode', 'json', 'output', 'user', 'user-agent', 'referer', 'cookie',
  'cookie-jar', 'form', 'form-string', 'upload-file', 'write-out', 'max-time', 'connect-timeout', 'config', 'proxy', 'cert', 'key', 'cacert', 'capath',
  'range', 'retry', 'retry-delay', 'retry-max-time', 'resolve', 'connect-to', 'interface', 'max-redirs', 'url', 'oauth2-bearer', 'dump-header', 'limit-rate',
  'unix-socket', 'stderr', 'trace', 'trace-ascii', 'proxy-user', 'output-dir', 'ciphers', 'tls-max', 'url-query', 'aws-sigv4', 'max-filesize', 'noproxy',
])
const SHORT_NAMES: Readonly<Record<string, string>> = {
  X: 'request', H: 'header', d: 'data', o: 'output', u: 'user', A: 'user-agent', b: 'cookie', F: 'form', T: 'upload-file', w: 'write-out',
  I: 'head', G: 'get', i: 'include', v: 'verbose', O: 'remote-name', e: 'referer',
}

type Option = { readonly name: string; readonly value: string }

/** curl's arguments as options and plain words, short clusters (`-sXPOST`) taken apart. */
const curlOptions = (args: readonly string[]): { readonly options: readonly Option[]; readonly urls: readonly string[] } => {
  const options: Option[] = []
  const urls: string[] = []
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? ''
    if (arg.startsWith('--')) {
      const name = arg.slice(2)
      const value = CURL_LONG_VALUES.has(name) ? args[++at] ?? '' : ''
      if (name === 'url') urls.push(value)
      else options.push({ name, value })
      continue
    }
    if (!arg.startsWith('-') || arg === '-') {
      urls.push(arg)
      continue
    }
    for (let letter = 1; letter < arg.length; letter += 1) {
      const short = arg[letter] ?? ''
      const name = SHORT_NAMES[short] ?? short
      if (!CURL_SHORT_VALUES.includes(short)) {
        options.push({ name, value: '' })
        continue
      }
      options.push({ name, value: letter + 1 < arg.length ? arg.slice(letter + 1) : args[++at] ?? '' })
      break
    }
  }
  return { options, urls }
}

const DATA = /^(?:data(?:-raw|-binary|-ascii|-urlencode)?|json|form(?:-string)?)$/
const REDIRECTION = /^(?:\d|&)?>>?(?:&\d)?(.*)$/

/** The words without redirects, and the file standard output goes to. */
const withoutRedirects = (words: readonly string[]): { readonly args: readonly string[]; readonly file: string | null } => {
  const args: string[] = []
  let file: string | null = null
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? ''
    if (word.startsWith(QUOTED)) {
      args.push(word.slice(QUOTED.length))
      continue
    }
    if (/^<<?-?/.test(word)) {
      if (/^<<?-?$/.test(word)) at += 1
      continue
    }
    const redirect = REDIRECTION.exec(word)
    if (redirect === null) {
      args.push(word)
      continue
    }
    if (/>&\d$/.test(word)) continue
    const target = redirect[1] === '' ? words[++at] ?? '' : redirect[1] ?? ''
    if (!word.startsWith('2')) file = target
  }
  return { args, file }
}

type Shared = Pick<HttpRequest, 'isLoop' | 'isCaptured' | 'isPiped' | 'isBackground'>

/** curl's arguments split at `--next`, which starts a request with options of its own. */
const nextGroups = (args: readonly string[]): readonly (readonly string[])[] => {
  const at = args.findIndex(arg => arg === '--next' || arg === '-:')
  return at < 0 ? [args] : [args.slice(0, at), ...nextGroups(args.slice(at + 1))]
}

const curlRequests = (words: readonly string[], stdin: string | undefined, shared: Shared): readonly HttpRequest[] => {
  const { args, file } = withoutRedirects(words)
  return nextGroups(args).flatMap(group => curlGroup(group, file, stdin, shared))
}

const curlGroup = (args: readonly string[], file: string | null, stdin: string | undefined, shared: Shared): readonly HttpRequest[] => {
  const { options, urls } = curlOptions(args)
  const last = (name: string): string | undefined => options.findLast(option => option.name === name)?.value
  const has = (name: string): boolean => options.some(option => option.name === name)
  const data = options.filter(option => DATA.test(option.name)).map(option => (option.value === '@-' && stdin !== undefined ? stdin : option.value))
  const isForm = has('form') || has('form-string')
  const method = last('request') ?? (has('head') ? 'HEAD' : has('get') ? 'GET' : has('upload-file') ? 'PUT' : data.length > 0 ? 'POST' : 'GET')
  const headers = [
    ...options.filter(option => option.name === 'header').map(option => option.value),
    ...(has('json') ? ['content-type: application/json'] : []),
    ...options.filter(option => option.name === 'cookie').map(option => `cookie: ${option.value}`),
    ...options.filter(option => option.name === 'user').map(option => `authorization: Basic ${option.value}`),
    ...options.filter(option => option.name === 'proxy-user' || option.name === 'U').map(option => `proxy-authorization: Basic ${option.value}`),
    ...options.filter(option => option.name === 'oauth2-bearer').map(option => `authorization: Bearer ${option.value}`),
  ]
  // The first output option goes with the first URL, the second with the second; a URL past them prints.
  const outputs = options.filter(option => option.name === 'output' || option.name === 'remote-name').map(option => option.value)
  // Every plain word is a URL to curl; one without a host is a leftover this reading missed.
  return urls.filter(url => /[.:/$]|^localhost/.test(url)).map((url, index) => ({
    tool: 'curl',
    method: method.toUpperCase(),
    url,
    headers,
    body: data.length === 0 ? null : data.join(isForm ? '\n' : '&'),
    outFile: outputs[index] ?? file,
    writeOut: last('write-out') ?? null,
    hasHeadersInOutput: has('include') || has('head'),
    ...shared,
  }))
}

const plain = (tool: string, method: string, url: string, shared: Shared, over: Partial<HttpRequest> = {}): HttpRequest =>
  ({ tool, method, url, headers: [], body: null, outFile: null, writeOut: null, hasHeadersInOutput: false, ...shared, ...over })

const optionValue = (args: readonly string[], names: readonly string[]): string | undefined => {
  for (const [at, arg] of args.entries()) {
    if (names.includes(arg)) return args[at + 1]
    const name = names.find(candidate => arg.startsWith(`${candidate}=`))
    if (name !== undefined) return arg.slice(name.length + 1)
  }
  return undefined
}

/** wget options whose value is the next word; short ones may close a cluster (`-qO file`). */
const WGET_VALUE = /^(?:-[a-zA-Z]*[OoPTtUiaewQlADRI]|--(?:header|method|(?:post|body)-(?:data|file)|(?:http-|proxy-)?(?:user|password)|output-(?:document|file)|directory-prefix|timeout|tries|user-agent|referer|wait|waitretry|limit-rate|(?:load|save)-cookies|input-file|(?:ca-)?certificate|private-key|level|execute))$/

const wgetRequests = (words: readonly string[], shared: Shared): readonly HttpRequest[] => {
  const { args } = withoutRedirects(words)
  const body = optionValue(args, ['--post-data', '--body-data']) ?? null
  const headers = args.flatMap((arg, at) => (arg === '--header' ? [args[at + 1] ?? ''] : arg.startsWith('--header=') ? [arg.slice(9)] : []))
  const password = optionValue(args, ['--password', '--http-password'])
  const user = optionValue(args, ['--user', '--http-user']) ?? ''
  const outputAt = args.findIndex(arg => /^-[a-zA-Z]*O$/.test(arg))
  const output = optionValue(args, ['--output-document']) ?? (outputAt < 0 ? undefined : args[outputAt + 1]) ?? args.find(arg => /^-[a-zA-Z]*O-$/.test(arg))
  const urls = args.filter((arg, at) => !arg.startsWith('-') && !WGET_VALUE.test(args[at - 1] ?? ''))
  return urls.map(url => plain('wget', (optionValue(args, ['--method']) ?? (body === null ? 'GET' : 'POST')).toUpperCase(), url, shared, {
    headers: password === undefined ? headers : [...headers, `authorization: Basic ${user}:${password}`],
    body,
    outFile: output === undefined ? '' : /^-|O-$/.test(output) ? null : output,
  }))
}

/** httpie options whose value is the next word. */
const HTTPIE_VALUE = /^(?:-[aAops]|--(?:auth|auth-type|session|session-read-only|output|print|style|pretty|timeout|verify|proxy|cert|cert-key))$/

const httpieRequests = (tool: string, words: readonly string[], shared: Shared): readonly HttpRequest[] => {
  const { args, file } = withoutRedirects(words)
  const rest = args.filter((arg, at) => !arg.startsWith('-') && !HTTPIE_VALUE.test(args[at - 1] ?? ''))
  const login = optionValue(args, ['-a', '--auth'])
  const method = /^[A-Z]+$/.test(rest[0] ?? '') ? rest.shift() : undefined
  const url = rest.shift()
  if (url === undefined) return []
  const headers = [...rest.filter(item => /^[\w-]+:(?!=)/.test(item)), ...(login === undefined ? [] : [`authorization: Basic ${login}`])]
  const fields = rest.filter(item => /^[^:=]+:?=/.test(item))
  return [plain(tool, method ?? (fields.length > 0 ? 'POST' : 'GET'), url.startsWith(':') ? `http://localhost${url}` : url, shared, {
    headers, body: fields.length === 0 ? null : fields.join('\n'), outFile: optionValue(args, ['-o', '--output']) ?? file,
  })]
}

/** `gh` commands that only read or set things on this machine. */
const GH_LOCAL = /^(?:auth|config|alias|completion|help|extension|version)$/

const ghRequests = (words: readonly string[], shared: Shared): readonly HttpRequest[] => {
  const { args, file } = withoutRedirects(words)
  const [verb = '', action = ''] = args.filter(arg => !arg.startsWith('-'))
  if (verb === '' || GH_LOCAL.test(verb)) return []
  if (verb !== 'api') return [plain('gh', 'GH', `https://api.github.com/${verb} ${action}`.trim(), shared, { outFile: file })]
  const fields = args.flatMap((arg, at) => (/^(?:-f|-F|--field|--raw-field)$/.test(arg) ? [args[at + 1] ?? ''] : []))
  const method = optionValue(args, ['-X', '--method']) ?? (fields.length > 0 || action === 'graphql' ? 'POST' : 'GET')
  const values: ReadonlySet<string> = new Set(['-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '-q', '--jq', '-t', '--template', '--input', '--hostname', '--cache'])
  const path = args.find((arg, at) => at > args.indexOf('api') && !arg.startsWith('-') && !values.has(args[at - 1] ?? '')) ?? ''
  return [plain('gh', method.toUpperCase(), /^https?:/.test(path) ? path : `https://api.github.com/${path.replace(/^\//, '')}`, shared, {
    body: fields.length === 0 ? null : fields.join('\n'), outFile: file,
  })]
}

/** The leading words of a command line, up to its first option: `repos pr create`. */
const leadingWords = (args: readonly string[]): readonly string[] => {
  const end = args.findIndex(arg => arg.startsWith('-'))
  return end < 0 ? args : args.slice(0, end)
}

const isHelp = (args: readonly string[]): boolean => args.includes('--help') || args.includes('-h')

/** `az` commands that only read or set things on this machine. */
const AZ_LOCAL = /^(?:config|configure|extension|version|find|interactive|cache|cloud|bicep|logout|account (?:show|set|clear|list)|devops configure)(?= |$)/
const AZ_GLOBAL_VALUE = /^(?:-o|--(?:output|query|subscription))$/
const AZ_GLOBAL = /^(?:-o.+|--(?:output|query|subscription)=.*|--(?:only-show-errors|debug|verbose))$/

/** Where the command starts, past options that may stand before it: `az -o json repos …`. */
const globalsEnd = (args: readonly string[]): number => {
  let at = 0
  while (AZ_GLOBAL_VALUE.test(args[at] ?? '') || AZ_GLOBAL.test(args[at] ?? '')) at += AZ_GLOBAL_VALUE.test(args[at] ?? '') ? 2 : 1
  return at
}
const AZ_DEVOPS = /^(?:repos|pipelines|boards|artifacts|devops)$/

const AZ_SECRET_OPTION = /^--?[\w-]*(?:password|secret|token|key|connection-string|key-value)$/
const AZ_SECRET_PRINTED = /\bsecret (?:show|download)\b|\bget-access-token\b|\bcredentials?\b|\bkeys?\b|\bconnection-string\b|\blist-(?:keys|connection-strings|publishing-\w+)\b|\bcreate-for-rbac\b|\bappsettings\b|\bgenerate-sas\b|\/list\w*(?:Keys|Secrets|Credentials|Sas)\b|\/config\/\w+\/list\b|\.vault\.azure\.net\/secrets\//

/** The secret values among an `az` command's options. `-p` is a password to a login and a project elsewhere. */
const azSecrets = (command: string, args: readonly string[]): readonly string[] => args.flatMap((arg, at) => {
  const equals = arg.startsWith('--') ? arg.indexOf('=') : -1
  const name = equals < 0 ? arg : arg.slice(0, equals)
  const isSecret = AZ_SECRET_OPTION.test(name) || (name === '-p' && /\blogin$/.test(command)) || (name === '--value' && /\b(?:secret|variable)\b/.test(command))
  return isSecret ? [equals < 0 ? args[at + 1] ?? '' : arg.slice(equals + 1)] : []
}).filter(value => !value.startsWith('-'))

/** Azure's own CLI. It does not print the address it calls, so a row says the service and the command. */
const azRequests = (words: readonly string[], shared: Shared): readonly HttpRequest[] => {
  const { args, file } = withoutRedirects(words)
  const verbs = leadingWords(args.slice(globalsEnd(args)))
  const command = verbs.join(' ')
  const secrets = azSecrets(command, args)
  const about = verbs[0] === 'rest' ? optionValue(args, ['--url', '--uri', '-u']) ?? '' : command
  const isSecretPrinted = (!shared.isCaptured || shared.isPiped === true) && (AZ_SECRET_PRINTED.test(about) || args.includes('--expose-token'))
  return azCalls(args, verbs, command, file, shared).map(request => ({ ...request, ...(secrets.length === 0 ? {} : { secrets }), ...(isSecretPrinted ? { isSecretPrinted } : {}) }))
}

const azCalls = (args: readonly string[], verbs: readonly string[], command: string, file: string | null, shared: Shared): readonly HttpRequest[] => {
  if (command === '' || (AZ_LOCAL.test(command) && !args.includes('--refresh')) || isHelp(args)) return []
  if (command === 'rest') {
    const url = optionValue(args, ['--url', '--uri', '-u'])
    const body = optionValue(args, ['--body', '-b']) ?? null
    return url === undefined ? [] : [plain('az', (optionValue(args, ['--method', '-m']) ?? 'GET').toUpperCase(), url.startsWith('/') ? `https://management.azure.com${url}` : url, shared, { body, outFile: file })]
  }
  if (!AZ_DEVOPS.test(verbs[0] ?? '')) return [plain('az', 'AZ', `https://azure.com/${command}`, shared, { label: command, outFile: file })]
  const base = (optionValue(args, ['--organization', '--org']) ?? 'https://dev.azure.com').replace(/\/+$/, '')
  if (command === 'devops invoke') {
    const path = [optionValue(args, ['--area']), optionValue(args, ['--resource'])].filter(part => part !== undefined).join('/')
    return [plain('az', (optionValue(args, ['--http-method']) ?? 'GET').toUpperCase(), `${base}/${path}`, shared, { label: path, outFile: optionValue(args, ['--out-file']) ?? file })]
  }
  // Which one, and what it is set to: `repos pr update 341 completed` is a merge.
  const [id, status] = [optionValue(args, ['--id']), optionValue(args, ['--status'])]
  const about = [command, id, status].filter(part => part !== undefined).join(' ')
  const label = command === 'repos pr update' && id !== undefined && status !== undefined ? `pr ${id} → ${status}` : about.replace(/^repos /, '')
  return [plain('az', 'AZ', `${base}/${about}`, shared, { label, outFile: file })]
}

const GIT_REMOTE = /^(?:push|fetch|pull|clone|ls-remote)$/
/** git options before its command, and options of the remote commands, whose value is the next word. */
const GIT_GLOBAL_VALUE = /^(?:-[Cc]|--(?:git-dir|work-tree|namespace|exec-path|super-prefix|config-env))$/
const GIT_LONG_VALUE = /^--(?:branch|config|depth|deepen|jobs|origin|push-option|receive-pack|upload-pack|repo|reference|separate-git-dir|server-option|shallow-since|shallow-exclude|strategy|strategy-option|template|filter|refmap|negotiation-tip)$/
/** The short options of each command that take a value: `-u` is one for a clone and a switch for a push. */
const GIT_SHORT_VALUES: Readonly<Record<string, string>> = { push: 'o', fetch: 'jo', pull: 'sXjo', clone: 'bcjou', 'ls-remote': 'o' }

/** Whether the next word is this option's value; one written onto its option, as in `-Xtheirs`, takes no other. */
const takesNext = (verb: string, option: string): boolean => {
  const letters = GIT_SHORT_VALUES[verb] ?? ''
  return GIT_LONG_VALUE.test(option) || (/^-[a-zA-Z]+$/.test(option) && [...option].findIndex(letter => letters.includes(letter)) === option.length - 1)
}

/** A remote as an address: a name stays a name, `git@host:path` becomes a URL, a folder is none. */
const gitAddress = (remote: string): string | null => {
  if (/^file:|^[./~]/.test(remote)) return null
  const scp = /^(?:[^/@:]+@)?([^/:]+):(?!\/\/)(.+)$/.exec(remote)
  return scp === null ? remote : `ssh://${scp[1]}/${scp[2]}`
}

/** A git command that talks to a remote. A remote's name is shown as it stands: its address is not in the command. */
const gitRequests = (words: readonly string[], shared: Shared): readonly HttpRequest[] => {
  const { args } = withoutRedirects(words)
  let at = 0
  while (args[at]?.startsWith('-') === true) at += GIT_GLOBAL_VALUE.test(args[at] ?? '') ? 2 : 1
  const verb = args[at] ?? ''
  const rest = args.slice(at + 1)
  const named = rest.filter((arg, index) => !arg.startsWith('-') && !takesNext(verb, rest[index - 1] ?? ''))
  // `ls-remote -h origin` asks for heads, not for help.
  const wantsHelp = isHelp(verb === 'ls-remote' && named.length > 0 ? rest.filter(arg => arg !== '-h') : rest)
  if (!GIT_REMOTE.test(verb) || wantsHelp || rest.includes('--get-url')) return []
  if (verb === 'clone' && named.length === 0) return []
  const address = gitAddress(named[0] ?? optionValue(rest, ['--repo']) ?? (rest.includes('--all') ? 'all remotes' : 'origin'))
  if (address === null) return []
  const what = [verb, ...(verb === 'clone' ? [] : named.slice(1))].join(' ')
  return [plain('git', 'GIT', `${address}${address.includes('/') ? ' ' : '/'}${what}`, shared, { label: what })]
}

const SCRIPT_RUNNER = /^(?:python[\d.]*|node|deno|bun|ruby|tsx)$/
const SCRIPT_HTTP = /\brequests\.|\bhttpx\b|\burllib|\bfetch\(|\baxios\b|\baiohttp\b|\bhttp\.client\b|\bNet::HTTP\b/
const SCRIPT_URL = /https?:\/\/[^\s"'`<>)\\]+/g

/** A script written into the command: one row with the URLs it names. A script in a file is not opened. */
const scriptRequests = (program: string, words: readonly string[], stdin: string | undefined, shared: Shared): readonly HttpRequest[] => {
  const source = [...words, stdin ?? ''].join('\n')
  if (!SCRIPT_HTTP.test(source)) return []
  const urls = [...new Set(source.match(SCRIPT_URL) ?? [])]
  const [first] = urls
  return first === undefined ? [] : [plain(program, 'SCRIPT', first, shared, { body: urls.length > 1 ? urls.join('\n') : null })]
}

/** A tool that talks to a service of its own: npm, docker, ssh and the like. */
const toolRequests = (program: string, words: readonly string[], shared: Shared): readonly HttpRequest[] => {
  const { args, file } = withoutRedirects(words)
  const call = toolCall(program, args)
  if (call === null) return []
  const isSecretPrinted = call.isSecretPrinted && (!shared.isCaptured || shared.isPiped === true)
  return [plain(program, call.method, call.url, shared, {
    label: call.label, service: { name: call.service, place: call.place }, outFile: file, ...(call.verb === undefined ? {} : { verb: call.verb }),
    ...(call.secrets.length === 0 ? {} : { secrets: call.secrets }), ...(isSecretPrinted ? { isSecretPrinted } : {}),
  })]
}

const requestsIn = ({ words, stdin, isLoop, isCaptured, isPiped, isBackground }: ShellPart): readonly HttpRequest[] => {
  const [path = '', ...args] = words
  const program = path.split('/').pop() ?? ''
  const shared: Shared = { isLoop, isCaptured, ...(isPiped === true ? { isPiped } : {}), ...(isBackground === true ? { isBackground } : {}) }
  if (program === 'curl') return curlRequests(args, stdin, shared)
  if (program === 'wget') return wgetRequests(args, shared)
  if (program === 'http' || program === 'https' || program === 'xh') return httpieRequests(program, args, shared)
  if (program === 'gh') return ghRequests(args, shared)
  if (program === 'az') return azRequests(args, shared)
  if (program === 'git') return gitRequests(args, shared)
  if (args[0] === '-m' && args[1] === 'pip') return toolRequests('pip', args.slice(2), shared)
  // `bun` both runs scripts and installs packages.
  const scripted = SCRIPT_RUNNER.test(program) ? scriptRequests(program, args, stdin, shared) : []
  return scripted.length > 0 ? scripted : toolRequests(program, args, shared)
}

/** Commands that print nothing when they work, and the words a loop is made of. */
const SILENT: ReadonlySet<string> = new Set(['cd', 'sleep', 'true', ':', 'set', 'for', 'done', 'fi', 'mkdir', 'source', '.', 'unset', 'wait'])

/** Reads the requests a shell command makes, without running anything. */
export const parseCommand = (command: string): ParsedCommand => {
  // Most commands make no request; this look costs next to nothing.
  if (!/\b(?:curl|wget|https?|xh|gh|az)\b/.test(command) && !NAMES_TOOL.test(command) && !(/\bgit\b/.test(command) && /\b(?:push|fetch|pull|clone|ls-remote)\b/.test(command))) return { requests: [], isOutputOwn: false, partCount: 0 }
  const parts = shellParts(command)
  const read = parts.map(part => ({ part, requests: requestsIn(part) }))
  const isEchoOwn = ({ words }: ShellPart): boolean => words[0] === 'echo' && words.slice(1).join('').trim() === ''
  return {
    requests: read.flatMap(({ requests }) => requests),
    isOutputOwn: read.every(({ part, requests }) => requests.length > 0 || SILENT.has(part.words[0] ?? '') || isEchoOwn(part)),
    partCount: parts.length,
  }
}
