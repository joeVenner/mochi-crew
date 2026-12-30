import type { NetCall } from './netLog'
import { parseCommand } from './netParse'
import { MASK, redactSecrets } from './redact'
import { isCredentialPath, maskForModel } from './tutorDigest'

/** Header, variable and query names whose value is hidden. */
const SECRET_NAME = /key|secret|token|auth(?!or)|cookie|session|credential|passw|passphrase|pwd|signature|(?:^|_)pat(?:$|_)/i
/** JSON names: narrower, as `key` and `auth` alone are everyday words in data. */
const SECRET_FIELD = /secret|token|passw|passphrase|pwd|credential|cookie|authorization|(?:api|access|private|secret|auth|signing|encryption)[_-]?key|session[_-]?id/i
// The run of backslashes is bounded, so a long one is not rescanned from each of them.
const JSON_FIELD = /(\\{0,16})"([\w.-]{1,80})\1"\s*:\s*/g
/** Characters that draw nothing; inside a name they would hide it from every rule. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g
/** Shorter values are left to the patterns: hiding `1` everywhere would hide the call. */
const MIN_LITERAL = 4
const MAX_LINE = 256 * 1024
const PLAIN_VALUE = /^(?:true|false|null|none|basic|bearer|undefined)$/i

const ASSIGNED = /(?:^|[\s;&|(])([A-Za-z_]\w{0,80})=("[^"]*"|'[^']*'|[^\s;&|]+)/g

/** Where the JSON string opened before `from` ends: at a quote escaped no deeper than its own. */
const stringEnd = (text: string, from: number, depth: number): number => {
  let slashes = 0
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === '"' && slashes <= depth) return at - slashes
    slashes = text[at] === '\\' ? slashes + 1 : 0
  }
  return text.length
}

/** Where the list or object opened at `from` closes, and whether it holds any string value or name. */
const groupEnd = (text: string, from: number, depth: number): number => {
  let open = 0
  for (let at = from; at < text.length; at += 1) {
    const char = text[at] ?? ''
    if (char === '"') at = stringEnd(text, at + 1, depth) + depth
    else if (char === '[' || char === '{') open += 1
    else if ((char === ']' || char === '}') && (open -= 1) === 0) return at + 1
  }
  return text.length
}

/**
 * Hides the values of secret-named JSON fields: strings with escaped quotes, whole lists and
 * objects, JSON written inside a JSON string, and a value the 64 KB cut left without its end.
 */
export const maskJsonFields = (text: string): string => {
  let out = ''
  let from = 0
  JSON_FIELD.lastIndex = 0
  for (let match = JSON_FIELD.exec(text); match !== null; match = JSON_FIELD.exec(text)) {
    const [field, slashes = '', name = ''] = match
    if (!SECRET_FIELD.test(name)) continue
    const at = match.index + field.length
    const depth = slashes.length
    const quote = `${slashes}"`
    let end = at
    let masked = ''
    if (text.startsWith(quote, at)) {
      end = stringEnd(text, at + quote.length, depth)
      masked = `${quote}${MASK}`
    } else if (text[at] === '[' || text[at] === '{') {
      end = groupEnd(text, at, depth)
      // Counts, such as `"tokens": {"in": 5}`, are no secret; a string might be.
      // Nothing inside is secret either then, so the search goes on after it.
      if (!/:\s*\\*"|[[,]\s*\\*"/.test(text.slice(at, end).replace(/,\s*\\*"[^"]*"\s*:/g, ','))) {
        JSON_FIELD.lastIndex = end
        continue
      }
      masked = MASK
    } else continue
    out += text.slice(from, at) + masked
    from = end
    JSON_FIELD.lastIndex = Math.max(end, at)
  }
  return out + text.slice(from)
}

/** What only shows around HTTP calls, beside the rules shared with the rest of Mochi. */
const maskHttp = (text: string): string => text
  // curl's login, quoted or glued to its flag: `-u "me:pw"`, `-sume:pw`.
  .replace(/(\s(?:-[a-zA-Z]{0,8}u\s*|--(?:proxy-)?user(?:=|\s+)|--?a(?:uth)?(?:=|\s+))\\*["']?)([^\s:"'\\/]+):([^\s"'\\]+)/g, `$1$2:${MASK}`)
  .replace(/((?:\s-[a-zA-Z]{0,8}H\s*|--header(?:=|\s+))\\*["'])([\w-]+)(\s*:\s*)([^"'\\\n]+)/g, (match: string, flag: string, name: string, colon: string) =>
    SECRET_NAME.test(name) ? `${flag}${name}${colon}${MASK}` : match)
  .replace(/(\s(?:-b\s*|--cookie(?:=|\s+))\\*["']?)[^\s"'\\=]+=[^"'\\\n]+/g, `$1${MASK}`)
  .replace(/(\s--oauth2-bearer(?:=|\s+)\\*["']?)[^\s"'\\]+/g, `$1${MASK}`)
  .replace(/([?&](?:sig|signature|x-(?:amz|goog)-(?:signature|credential|security-token)|code|state)=)[^&\s"'#\\]{6,}/gi, `$1${MASK}`)
  .replace(/(:\/\/)[^\s/@:"'?#]+@/g, `$1${MASK}@`)
  // Services that put the secret in the path.
  .replace(/(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[^\s"'?\\]+/g, `$1${MASK}`)
  .replace(/(discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/)[^\s"'?\\]+/g, `$1${MASK}`)
  .replace(/(\/bot)\d{3,}:[\w-]+/g, `$1${MASK}`)
  // A password in YAML or a plain listing may hold spaces: the rest of its line goes.
  .replace(/^([ \t]*(?:-[ \t]+)?[\w.-]{0,40}(?:password|passwd|passphrase)[ \t]*:[ \t]*)(?=[^\s"'[{|>])[^\n]+$/gim, `$1${MASK}`)

/** The secret in a URL's login: `me:pw@host`, or a token alone before the `@`. */
const urlSecrets = (url: string): readonly string[] => {
  const rest = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  // `localhost:3000/@vite/client` has a port there, not a password.
  const login = /^[^/:@\s?#]+:(?!\d+(?:\/|$))([^\s?#]*)@/.exec(rest)?.[1] ?? /^([^/:@\s?#]+)@/.exec(rest)?.[1]
  const inPath = /hooks\.slack\.com\/(?:services|workflows|triggers)\/([^\s?]+)/.exec(url)?.[1] ?? /\/webhooks\/\d+\/([^\s/?]+)/.exec(url)?.[1] ?? /\/bot(\d{3,}:[\w-]+)/.exec(url)?.[1]
  return [...(login === undefined ? [] : [login, ...login.split('/')]), ...(inPath === undefined ? [] : [inPath])]
}

const headerSecrets = (header: string): readonly string[] => {
  const colon = header.indexOf(':')
  const name = header.slice(0, colon)
  if (colon < 0 || !SECRET_NAME.test(name)) return []
  const value = header.slice(colon + 1).trim()
  const bare = value.replace(/^(?:basic|bearer|token|digest)\s+/i, '')
  if (/cookie/i.test(name)) return [value, ...value.split(';').map(pair => pair.slice(pair.indexOf('=') + 1).trim())]
  // A login keeps its name: only what follows the colon is secret.
  return /^basic\s/i.test(value) && bare.includes(':') ? [bare.slice(bare.indexOf(':') + 1)] : [bare]
}

/** What is piped into a login, `sudo -S` or a store of secrets, which read it from their input. */
const PIPED_LOGIN = /\b(?:echo|printf)\s+([^|\n]{1,400})\|[^|;&\n]{0,200}(?:-stdin\b|\bsudo\s+-\w*S|\blogin\b|\b(?:ch)?passwd\b|\bpbcopy\b|\bsecrets?\b|\benv\s+add\b|--with-token\b)/g

const WORD = `("[^"]*"|'[^']*'|[^\\s"';&|]+)`
/**
 * Secrets by where they stand in a command, at any depth: inside `ssh host '…'` or a query no
 * parser here reads them. Each pattern's first group is the value.
 */
const PLACED_SECRETS: readonly RegExp[] = [
  new RegExp(`\\b(?:mysql|mysqldump|mysqladmin|mariadb)\\b[^|;&\\n]{0,400}?\\s-p${WORD}`, 'g'),
  new RegExp(`\\blogin\\b[^|;&\\n]{0,400}?\\s-p\\s*${WORD}`, 'g'),
  new RegExp(`\\bsshpass\\s+-p\\s*${WORD}`, 'g'),
  new RegExp(`\\b(?:vercel|vc|netlify|fly|flyctl)\\b[^|;&\\n]{0,400}?\\s-t\\s+${WORD}`, 'g'),
  new RegExp(`\\bredis-cli\\b[^|;&\\n]{0,400}?\\s-a\\s*${WORD}`, 'g'),
  new RegExp(`\\bput-parameter\\b[^|;&\\n]{0,400}?\\s--value[=\\s]${WORD}`, 'g'),
  new RegExp(`\\s--?(?:otp|[\\w-]{0,40}(?:password|passwd|passphrase|secret|secret-string|token|api-?key|access-?key|sse-c-key|source-key))[=\\s]\\s*${WORD}`, 'gi'),
  new RegExp(`\\b(?:twine|poetry|mongo\\w{0,10}|supabase|oc|cf)\\b[^|;&\\n]{0,400}?\\s-p[=\\s]*${WORD}`, 'g'),
  new RegExp(`\\bsqlcmd\\b[^|;&\\n]{0,400}?\\s-P\\s*${WORD}`, 'g'),
  new RegExp(`\\b(?:secrets?|env|variables?)\\b[^|;&\\n]{0,400}?\\s(?:--value|--body|-b)[=\\s]*${WORD}`, 'g'),
  new RegExp(`\\b(?:secrets?|env|variables?)(?:\\s+|:)set\\s+[\\w.-]+\\s+(?!-)${WORD}`, 'g'),
  new RegExp(`\\b(?:config|configure)\\s+(?:--?[\\w-]+\\s+){0,4}(?:set\\s+)?[^\\s-]\\S{0,200}(?:token|secret|password|passwd|_key|apikey|_auth|http-basic)\\S{0,40}\\s+(?!-)${WORD}`, 'gi'),
  new RegExp(`\\b(?:cargo|vault)\\s+login\\s+(?!-)${WORD}`, 'g'),
  // curl's certificate password and proxy login, and the tools that glue a password to a name.
  new RegExp(`\\bcurl\\b[^|;&\\n]{0,400}?\\s--(?:proxy-)?pass[=\\s]\\s*${WORD}`, 'g'),
  /\bcurl\b[^|;&\n]{0,400}?\s(?:-E|-U|--cert|--proxy-user)[=\s]*["']?[^\s:"']+:([^\s"';&|]+)/g,
  /\bsmbclient\b[^|;&\n]{0,400}?\s-U\s*["']?[^\s%"']+%([^\s"';&|]+)/g,
  /\blftp\b[^|;&\n]{0,400}?\s-u\s*["']?[^\s,"']+,([^\s"';&|]+)/g,
  new RegExp(`\\bnetlify\\b[^|;&\\n]{0,400}?\\s-a\\s*${WORD}`, 'g'),
  /\bopenssl\b[^|;&\n]{0,400}?\spass:([^\s"';&|]+)/g,
  new RegExp(`\\brclone\\b[^|;&\\n]{0,400}?\\spass[=\\s]${WORD}`, 'g'),
  new RegExp(`\\bmc\\s+alias\\s+set\\s+\\S+\\s+\\S+\\s+\\S+\\s+${WORD}`, 'g'),
  new RegExp(`\\bzip\\b[^|;&\\n]{0,400}?\\s-P\\s*${WORD}`, 'g'),
  new RegExp(`\\b7z\\w?\\b[^|;&\\n]{0,400}?\\s-p${WORD}`, 'g'),
  new RegExp(`\\bopenssl\\b[^|;&\\n]{0,400}?\\s-[kK]\\s+${WORD}`, 'g'),
  new RegExp(`\\bhtpasswd\\s+-\\w*b\\w*\\s+\\S+\\s+\\S+\\s+${WORD}`, 'g'),
  new RegExp(`\\bsecurity\\s+add-[^|;&\\n]{0,400}?\\s-w\\s+${WORD}`, 'g'),
  new RegExp(`\\s-(?:storepass|keypass|srcstorepass|deststorepass)\\s+${WORD}`, 'g'),
  new RegExp(`\\bssh-keygen\\b[^|;&\\n]{0,400}?\\s-[NP]\\s*${WORD}`, 'g'),
  // Whatever is handed over as input.
  new RegExp(`<<<\\s*${WORD}`, 'g'),
  // SQL and database shells.
  /\bpassword\(\s*["']([^"']+)/gi,
  /\bSETUSER\b[^|;&\n]{0,400}?\s["']?>([^\s"';&|]+)/gi,
  /\b(?:password|identified\s+by)\s+'([^']+)/gi,
  /\bauth\(\s*(?:["'][^"']*["']\s*,\s*)?["']([^"']+)/g,
  /\b(?:AUTH(?:\s+\w+(?=\s+[^\s-]))?|requirepass|masterauth)\s+([^\s"';&|]+)/g,
]
/** `fly secrets set NAME=…` and the like: every value given is one. */
const SET_SECRETS = /\b(?:secrets?\s+(?:set|put|import|create)|config:(?:set|add)|variables?\s+(?:--)?set|env\s+add)\b([^|;&\n]*)/g

const unquoted = (value: string): string => value.replace(/^(["'])([\s\S]*)\1$/, '$2')
/** A command with its continued lines as one. */
const joined = (command: string): string => command.replace(/\\\r?\n/g, ' ')
/** What is written into a file that keeps secrets. */
const WRITTEN = /\b(?:echo|printf)\s+([^|;&>\n]{1,400})(?:>{1,2}|\|\s*tee\s+(?:-a\s+)?)\s*["']?([^\s"';&|]+)/g
const wordsIn = (text: string): readonly string[] => text.trim().split(/\s+/).map(word => word.replace(/^["']|["']$/g, '')).flatMap(word => [word, ...word.split(/[:=]/).slice(1)])

const placedSecrets = (command: string): readonly string[] => [
  ...[...command.matchAll(WRITTEN)].flatMap(([, words = '', file = '']) => (isCredentialPath(file) && !HARMLESS_FILE.test(file) ? wordsIn(words) : [])),
  ...PLACED_SECRETS.flatMap(pattern => [...command.matchAll(pattern)].map(([, value = '']) => unquoted(value))),
  ...[...command.matchAll(SET_SECRETS)].flatMap(([, rest = '']) => [...rest.matchAll(/=("[^"]*"|'[^']*'|[^\s"']+)/g)].map(([, value = '']) => unquoted(value))),
  ...[...command.matchAll(/:\/\/[^\s/@:"'?#]*:([^\s/@"']+)@/g)].map(([, value = '']) => value),
]

/** The values a call itself shows to be secret, longest first. */
export const secretsOf = (call: NetCall): readonly string[] => {
  const command = call.command?.text ?? ''
  const requests = command === '' ? [] : parseCommand(command).requests
  const assigned = [...command.matchAll(ASSIGNED)].flatMap(([, name = '', value = '']) => (SECRET_NAME.test(name) ? [value.replace(/^(["'])([\s\S]*)\1$/, '$2')] : []))
  const piped = [...command.matchAll(PIPED_LOGIN)].flatMap(([, words = '']) => wordsIn(words))
  const found = [
    ...assigned,
    ...placedSecrets(joined(command)),
    ...piped,
    ...requests.flatMap(request => request.secrets ?? []),
    ...[...call.requestHeaders, ...call.responseHeaders, ...requests.flatMap(request => request.headers)].flatMap(headerSecrets),
    ...[call.url, ...requests.map(request => request.url)].flatMap(urlSecrets),
  ]
  // A `$NAME` or `$(…)` is not the secret, only where it comes from.
  return [...new Set(found)].filter(value => value.length >= MIN_LITERAL && !value.includes('$') && !PLAIN_VALUE.test(value)).sort((a, b) => b.length - a.length)
}

// A call is never changed in place, so what was found for it holds; it goes when the call does.
const secretsByCall = new WeakMap<NetCall, readonly string[]>()

/** Hides what looks like a secret in a text of its own, such as a file. */
export const maskText = (text: string): string => maskForModel(maskHttp(maskJsonFields(text.replace(INVISIBLE, ''))), MAX_LINE, MAX_LINE)

/** Commands that print a file, or lines of it. */
const READS_FILE = /\b(cat|bat|head|tail|less|more|nl|tac|grep|egrep|rg|ag|sed|awk|cut|jq|yq|strings|xxd|od|base64|diff|sort|tee|openssl|gpg|plutil|xargs|git\s+show)\s([^|;&\n]{1,2000})/g
/** Of these the first plain word is what to look for, not a file. */
const TAKES_PATTERN = /^(?:grep|egrep|rg|ag|sed|awk|jq|yq)$/
/** Code, notes, lockfiles and samples, which hold no secret whatever their name. */
const HARMLESS_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|c|h|cpp|cs|php|vue|svelte|css|html|md|mdx|lock|example|sample|template)$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|npm-shrinkwrap\.json|go\.sum)$/i
/** Commands that print the environment, or a credential from where one is kept. */
const PRINTS_CREDENTIAL: readonly RegExp[] = [
  /(?:^|[;&|(\n])[^\S\n]*(?:env|printenv|export(?:[^\S\n]+-p)?|set|declare[^\S\n]+-x)[^\S\n]*(?:$|[;&|)\n>]|2>)/,
  /\bprintenv\s+\w|\bexec\s[^|;&\n]{0,200}\s(?:env|printenv)\b|\/proc\/\w+\/environ\b|\bps\s+-?[a-z]*e[a-z]*ww|\bpbpaste\b/,
  /\b(?:echo|printf)\b[^|;&\n]{0,200}\$\{?(?!(?:OLD)?PWD\b)\w{0,60}(?:KEY|SECRET|TOKEN|PASS|PWD|CREDENTIAL|AUTH|_SK|_PAT)/,
  /\bgh\s+auth\s+(?:token|status\b[^|;&\n]{0,80}(?:-t|--show-token)\b)|\bsecurity\s+(?:find|dump)-|\bop\s+(?:read|item\s+get)\b|\bpass\s+show\b|\bvault\s+(?:read|kv\s+get|token)\b|\bdoppler\s+secrets\b|\bgit\s+credential\b/,
  /\b(?:config|configure)\s+(?:--?[\w-]+\s+){0,4}get\s+\S{0,200}(?:pass|token|secret|_key|_auth)|\bconfig\s+(?:--?[\w-]+\s+){0,4}--get\s+\S{0,200}(?:pass|token|secret|key|auth)/i,
  /\bterraform\s+output\b[^|;&\n]{0,200}-(?:raw|json)\b|\b(?:docker|podman)\s+(?:container\s+)?inspect\b|\bcompose\b[^|;&\n]{0,200}\sconfig\b/,
  /\b(?:open|read\w{0,20})\(\s*["'][^"'\n]{0,200}\.env\b/i,
]

const readsCredential = (command: string): boolean => {
  // What `$(…)` prints goes to the command around it, not to the screen.
  const text = joined(command).replace(/\$\([^()]{0,2000}\)|`[^`\n]{0,2000}`/g, ' ')
  if (PRINTS_CREDENTIAL.some(pattern => pattern.test(text))) return true
  return [...text.matchAll(READS_FILE)].some(([, program = '', rest = '']) => {
    const words = (rest.match(/"[^"]*"|'[^']*'|[^\s<>"']+/g) ?? []).map(unquoted).filter(word => !word.startsWith('-'))
    const files = TAKES_PATTERN.test(program) ? words.slice(1) : words
    // `git show HEAD:.env` names the file after its colon.
    return files.map(word => word.slice(word.lastIndexOf(':') + 1)).some(word => word !== '' && !HARMLESS_FILE.test(word) && isCredentialPath(word))
  })
}

/** Whether the call's command prints a secret with nothing beside it to tell which part it is. */
export const printsSecret = (call: NetCall): boolean =>
  call.command !== undefined && (readsCredential(call.command.text) || parseCommand(call.command.text).requests.some(request => request.isSecretPrinted === true))

/** Hides a call's secrets in any text shown of it: first those it names, then what looks like one. */
export const maskCallText = (call: NetCall, text: string): string => {
  const secrets = secretsByCall.get(call) ?? secretsOf(call)
  secretsByCall.set(call, secrets)
  const known = secrets.reduce((masked, secret) => masked.split(secret).join(MASK), text.replace(INVISIBLE, ''))
  return maskText(known)
}

/** The same for a header line, where the name alone decides. */
export const maskHeader = (call: NetCall, header: string): string => {
  const colon = header.indexOf(':')
  return colon > 0 && SECRET_NAME.test(header.slice(0, colon)) ? redactSecrets(`${header.slice(0, colon)}: ${MASK}`) : maskCallText(call, header)
}
