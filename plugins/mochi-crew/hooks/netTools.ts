import type { NetPlace } from '../types'

/** A command line tool's call to its service, as far as the command itself says. */
export type ToolCall = {
  /** What the row shows: `NPM`. */
  readonly method: string
  readonly service: string
  readonly place: NetPlace
  readonly label: string
  /** The subcommand, which tells `npm ci` from `npm test` among a command's processes. */
  readonly verb?: string
  /** The address, when the command names one; else empty. */
  readonly url: string
  readonly secrets: readonly string[]
  /** What it prints is itself a secret. */
  readonly isSecretPrinted: boolean
}

/** A tool that talks to one service. `remote` matches the words of a command that surely goes there. */
type ServiceTool = {
  readonly service: string
  readonly remote: RegExp
  /** Options whose value is the next word, so it is not read as part of the command. */
  readonly values?: RegExp
  /** Options that keep the command on this machine. */
  readonly offline?: RegExp
  readonly method?: string
  readonly place?: NetPlace
}

// A command that only may go out (`npm test`, `docker run`, `cargo build`) is left to the watcher,
// which sees whether it did.
const NPM: ServiceTool = {
  service: 'npm registry',
  remote: /^(?:i|install|ci|add|update|up|upgrade|dlx|view|info|publish|unpublish|deprecate|audit|outdated|search|login|whoami|create|fetch|dist-tag|owner|access|token)\b|^init \S/,
  values: /^(?:--(?:prefix|registry|cache|workspace|filter|dir|cwd|tag|loglevel|otp|userconfig)|-[CwF])$/,
  offline: /^--offline$/,
}
const PIP: ServiceTool = {
  service: 'PyPI',
  remote: /^(?:install|download|search|index)\b/,
  values: /^(?:-[rceti]|--(?:requirement|constraint|editable|target|index-url|extra-index-url|platform|python-version|only-binary|no-binary|proxy|cache-dir|dest))$/,
  offline: /^--no-index$/,
}
const APT: ServiceTool = { service: 'package mirror', remote: /^(?:update|install|upgrade|dist-upgrade|full-upgrade|add|download)\b/, values: /^-[ot]$/ }
const HELM_VALUES = /^(?:-[nf]|--(?:namespace|kube-context|kubeconfig|values|set|set-string|version|repo|timeout))$/
const KUBECTL: ServiceTool = {
  service: 'kubernetes', method: 'KUBE', place: 'unknown',
  remote: /^(?!(?:config|completion|kustomize|plugin|options|help)\b)\S/,
  values: /^(?:-[nfloc]|--(?:namespace|context|cluster|kubeconfig|filename|selector|output|container|user|token|server))$/,
  offline: /^--(?:client|dry-run=client)$/,
}
const TERRAFORM: ServiceTool = { service: 'terraform providers', method: 'TF', remote: /^(?:init|plan|apply|destroy|refresh|import|login|get)\b/, values: /^-(?:target|var|var-file|out)$/ }
const FLY: ServiceTool = { service: 'fly.io', remote: /^(?!(?:version|help|settings|completion)\b)\S/, values: /^(?:-[ac]|--(?:app|config|org|region|access-token))$/ }
const VERCEL: ServiceTool = { service: 'Vercel', remote: /^(?!(?:build|dev|help|telemetry)\b)/, values: /^(?:-[tAS]|--(?:token|scope|cwd|local-config|global-config))$/ }

const SERVICE_TOOLS: Readonly<Record<string, ServiceTool>> = {
  npm: NPM,
  pnpm: NPM,
  yarn: { ...NPM, remote: /^$|^(?:install|add|up|upgrade|dlx|create|info|outdated|audit|publish|npm)\b/ },
  bun: { ...NPM, remote: /^(?:i|install|add|update|outdated|publish|create|audit)\b/ },
  // A bare `npx eslint` mostly runs what is installed; a version or a `create-` package is fetched.
  npx: { ...NPM, remote: /^(?:@[\w.-]+\/)?[\w.-]+@|^(?:@[\w.-]+\/)?create-/, values: /^(?:-p|--package)$/ },
  bunx: { ...NPM, remote: /^(?:@[\w.-]+\/)?[\w.-]+@|^(?:@[\w.-]+\/)?create-/ },
  pip: PIP,
  pip3: PIP,
  uv: { ...PIP, remote: /^(?:sync|add|lock|publish|pip (?:install|sync|compile)|tool (?:install|upgrade)|python install)\b/, values: /^(?:--(?:project|directory|python|index|index-url|extra|group)|-p)$/, offline: /^--offline$/ },
  pipx: { service: 'PyPI', remote: /^(?:install|upgrade|upgrade-all)\b/ },
  poetry: { service: 'PyPI', remote: /^(?:install|add|update|lock|publish|search)\b/, values: /^(?:-[GC]|--(?:group|directory|project))$/ },
  conda: { service: 'conda', remote: /^(?:install|create|update|search)\b/, values: /^(?:-[ncp]|--(?:name|channel|prefix))$/, offline: /^--offline$/ },
  gem: { service: 'RubyGems', remote: /^(?:install|update|push|search|fetch|outdated)\b/ },
  bundle: { service: 'RubyGems', remote: /^$|^(?:install|update|add|outdated)\b/, offline: /^--local$/ },
  composer: { service: 'Packagist', remote: /^(?:install|update|require|create-project|outdated|search|audit)\b/, values: /^(?:-d|--working-dir)$/ },
  cargo: { service: 'crates.io', remote: /^(?:install|fetch|publish|search|add|update|yank)\b/, values: /^--(?:manifest-path|path|git|version|features)$/, offline: /^--(?:offline|path)$/ },
  go: { service: 'Go modules', remote: /^(?:get|mod (?:download|tidy)|install \S*@)/, values: /^-C$/ },
  brew: { service: 'Homebrew', remote: /^(?:install|reinstall|upgrade|update|fetch|search|tap \S)/ },
  apt: APT,
  'apt-get': APT,
  apk: APT,
  dnf: APT,
  yum: APT,
  kubectl: KUBECTL,
  helm: { ...KUBECTL, method: 'HELM', remote: /^(?:install|upgrade|uninstall|list|ls|status|rollback|get|history|test|pull|push|repo (?:add|update)|search (?:hub|repo))\b/, values: HELM_VALUES, offline: /^--dry-run=client$/ },
  gcloud: { service: 'Google Cloud', remote: /^(?!(?:config|version|info|help|topic|auth list)\b)\S/, values: /^--(?:project|format|account|region|zone|configuration|filter)$/ },
  gsutil: { service: 'Google Cloud', remote: /^(?!(?:version|help)\b)\S/, values: /^-[oh]$/ },
  bq: { service: 'Google Cloud', remote: /^(?!(?:version|help)\b)\S/ },
  terraform: TERRAFORM,
  tofu: TERRAFORM,
  wrangler: { service: 'Cloudflare', remote: /^(?:deploy|publish|login|whoami|tail|secret|pages (?!dev)|queues|versions|deployments|rollback|delete|d1|kv|r2|hyperdrive|vectorize)/, values: /^(?:-[ce]|--(?:config|env|name|command|file))$/, offline: /^--(?:local|dry-run)$/ },
  vercel: VERCEL,
  vc: VERCEL,
  netlify: { service: 'Netlify', remote: /^(?!(?:dev|build|help|completion)\b)\S/, values: /^(?:-[ams]|--(?:auth|message|site|dir))$/ },
  fly: FLY,
  flyctl: FLY,
  supabase: { service: 'Supabase', remote: /^(?:db (?:push|pull)|link|login|projects|functions (?:deploy|list|delete)|secrets)\b/, values: /^(?:-p|--(?:project-ref|password|db-url|workdir))$/, offline: /^--local$/ },
  heroku: { service: 'Heroku', remote: /^(?!(?:help|local|version|autocomplete)\b)\S/, values: /^(?:-[ar]|--(?:app|remote))$/ },
  firebase: { service: 'Firebase', remote: /^(?!(?:emulators|serve|help)\b)\S/, values: /^(?:-P|--(?:project|token|only))$/ },
  railway: { service: 'Railway', remote: /^(?:up|deploy|login|link|logs|status|variables|redeploy|whoami)\b/ },
  stripe: { service: 'Stripe', remote: /^(?!(?:help|version|completion|config)\b)\S/, values: /^--(?:api-key|project-name)$/ },
  glab: { service: 'GitLab', remote: /^(?!(?:config|completion|help|version|alias|auth)\b)\S/, values: /^(?:-R|--repo)$/ },
}

/** `wrangler` keeps these on this machine unless told otherwise. */
const WRANGLER_LOCAL = /^(?:d1 (?:execute|export|migrations (?:apply|list))|kv (?:key|bulk)|r2 object)\b/

const SECRET_OPTION = /^--?[\w-]*(?:password|passwd|secret|token|api-?key|access-?key|auth)$/i
/** Commands whose output is a credential. */
const SECRET_PRINTED = /^(?:(?:npm|pnpm) token\b|aws (?:secretsmanager get-secret-value|ssm get-parameter|sts (?:assume-role|get-session-token|get-federation-token)|ecr\S* get-login-password|iam create-access-key|configure export-credentials|codeartifact get-authorization-token|kms decrypt)|gcloud (?:.* )?(?:print-(?:access|identity)-token|secrets versions access|keys create)|kubectl (?:get|describe|edit) (?:\S+,)?secrets?\b|kubectl create token|heroku (?:auth:token|config)\b|fly(?:ctl)? tokens?\b|(?:vercel|vc) env\b|supabase (?:secrets|projects api-keys)|railway variables|terraform login)/

/** Options that stand alone, so the next word is the command's own. */
const ALONE = /^-(?:[DEOUgqy]|-(?:no-[\w-]+|save|save-dev|save-exact|dev|exact|global|yes|upgrade|force|frozen-lockfile|immutable|quiet|verbose|prod|production|json|all|all-namespaces|cask|remote|user|pre|locked|legacy-peer-deps|delete|recursive|watch|wait|install|atomic|create-namespace|auto-approve))$/
/** Words after which a value may stand without an option. */
const SENSITIVE = /^(?:secrets?|env|variables?|vars?|config|login|auth|tokens?)(?::\S*)?$/i

/**
 * The words of a command that are safe to show in the list: a word after an option not known to
 * stand alone may be a secret, and so may what follows `secret set NAME`.
 */
const shownWords = (args: readonly string[], values: RegExp | undefined): readonly string[] => {
  const end = args.findIndex(arg => arg.startsWith('<<'))
  const words = (end < 0 ? args : args.slice(0, end)).filter((arg, at) => {
    const before = args[at - 1] ?? ''
    return !arg.startsWith('-') && values?.test(before) !== true && (!before.startsWith('-') || before.includes('=') || ALONE.test(before))
  })
  const at = words.findIndex(word => SENSITIVE.test(word))
  const [sensitive = '', next = ''] = words.slice(Math.max(0, at))
  if (at < 0) return words
  const hasNext = !sensitive.includes(':') && (/^login$/i.test(sensitive) ? /^[\w-]+(?:\.[\w-]+)+(?::\d+)?$/.test(next) : /^[a-z][a-z-]*$/.test(next))
  return words.slice(0, at + (hasNext ? 2 : 1))
}

/** A setting's value may be a secret whatever its name, so a label keeps only the name. */
const withoutValues = (label: string): string => label.replace(/(^|\s)([^\s=]+)=\S+/g, '$1$2=…')
/** The program a remote shell runs: the rest of its command may hold anything. */
const remoteProgram = (words: readonly string[]): string => {
  const [first = ''] = words.join(' ').trim().split(/\s+/)
  return first === '' ? 'session' : /^[\w./-]{1,60}$/.test(first) ? first : 'a command'
}
/** A query without its quoted values. */
const queryLabel = (query: string): string => query.replace(/'[^']*'?|"[^"]*"?/g, '…')

const wordsOf = (args: readonly string[], values: RegExp | undefined): readonly string[] =>
  args.filter((arg, at) => !arg.startsWith('-') && values?.test(args[at - 1] ?? '') !== true)

const valueOf = (args: readonly string[], names: readonly string[]): string | undefined => {
  for (const [at, arg] of args.entries()) {
    if (names.includes(arg)) return args[at + 1]
    const name = names.find(candidate => (candidate.startsWith('--') ? arg.startsWith(`${candidate}=`) : arg.length > 2 && arg.startsWith(candidate)))
    if (name !== undefined) return arg.slice(name.length + (name.startsWith('--') ? 1 : 0))
  }
  return undefined
}

const secretOptions = (args: readonly string[]): readonly string[] => args.flatMap((arg, at) => {
  const equals = arg.indexOf('=')
  const name = equals < 0 ? arg : arg.slice(0, equals)
  return SECRET_OPTION.test(name) ? [equals < 0 ? args[at + 1] ?? '' : arg.slice(equals + 1)] : []
}).filter(value => !value.startsWith('-'))

type Known = Partial<ToolCall> & Pick<ToolCall, 'service' | 'label'>
const callOf = (program: string, args: readonly string[], known: Known): ToolCall => ({
  method: program.toUpperCase(), place: 'external', url: '',
  isSecretPrinted: SECRET_PRINTED.test(`${program} ${known.label}`),
  ...known,
  secrets: [...secretOptions(args), ...(known.secrets ?? [])],
})

const LOCAL_HOST = /^(?:localhost|127\.|0\.0\.0\.0|\[?::1\]?$)/i
const PRIVATE_NETWORK = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)|\.(?:local|localhost)$/i

/** Where a bare host is; a variable hides it. */
const placeOfHost = (host: string): NetPlace => (host === '' || host.includes('$') ? 'unknown' : LOCAL_HOST.test(host) || PRIVATE_NETWORK.test(host) ? 'local' : 'external')
const shownHost = (host: string, port: string): string => (LOCAL_HOST.test(host) ? `local${port === '' ? '' : ` :${port}`}` : `${host}${port === '' ? '' : `:${port}`}`)

const withoutUser = (host: string): string => host.slice(host.lastIndexOf('@') + 1)
const SSH_VALUES = /^-[BbcDEeFIiJLlmOopQRSWwP]$/
const RSYNC_VALUES = /^(?:-[efBMT]|--(?:rsh|exclude|include|files-from|exclude-from|include-from|port|bwlimit|filter|log-file|password-file))$/
/** `host:path`, as scp and rsync write a remote end. A folder's name may hold a colon after a slash. */
const REMOTE_END = /^(?:rsync:\/\/)?((?:[^/@:\s]+@)?(?:\[[^\]]+\]|[^/:\s]+)):/

const sshCall = (program: string, args: readonly string[]): ToolCall | null => {
  // Everything after the host is the command that runs there, its options included.
  if (/^-[a-zA-Z]*[GVQ]/.test(args[0] ?? '')) return null
  const at = args.findIndex((arg, index) => !arg.startsWith('-') && !SSH_VALUES.test(args[index - 1] ?? ''))
  if (at < 0) return null
  const host = withoutUser((args[at] ?? '').replace(/^ssh:\/\//, '')).replace(/[:/].*$/, '')
  return callOf(program, [], { service: shownHost(host, valueOf(args.slice(0, at), ['-p']) ?? ''), place: placeOfHost(host), label: remoteProgram(args.slice(at + 1)), url: `ssh://${host}` })
}

const copyCall = (program: string, args: readonly string[]): ToolCall | null => {
  const ends = wordsOf(args, program === 'rsync' ? RSYNC_VALUES : SSH_VALUES)
  const end = ends.find(word => REMOTE_END.test(word))
  if (end === undefined) return null
  const host = withoutUser(REMOTE_END.exec(end)?.[1] ?? '')
  const isUpload = end === ends.at(-1)
  return callOf(program, args, { service: shownHost(host, ''), place: placeOfHost(host), label: `${isUpload ? 'to' : 'from'} ${end.slice(end.indexOf(':') + 1) || '~'}`, url: `ssh://${host}` })
}

type Database = { readonly port: string; readonly portOptions: readonly string[]; readonly query: readonly string[]; readonly passwords: readonly string[]; readonly defaultHost?: string }
const DATABASES: Readonly<Record<string, Database>> = {
  psql: { port: '5432', portOptions: ['-p', '--port'], query: ['-c', '--command'], passwords: [] },
  pg_dump: { port: '5432', portOptions: ['-p', '--port'], query: [], passwords: [] },
  pg_restore: { port: '5432', portOptions: ['-p', '--port'], query: [], passwords: [] },
  mysql: { port: '3306', portOptions: ['-P', '--port'], query: ['-e', '--execute'], passwords: ['-p', '--password'] },
  mysqldump: { port: '3306', portOptions: ['-P', '--port'], query: [], passwords: ['-p', '--password'] },
  'redis-cli': { port: '6379', portOptions: ['-p'], query: [], passwords: ['-a', '--pass'], defaultHost: 'localhost' },
  mongosh: { port: '27017', portOptions: ['--port'], query: [], passwords: ['-p', '--password'], defaultHost: 'localhost' },
}
const DATABASE_URL = /^[a-z][a-z0-9+]*:\/\/(?:[^\s/]*@)?(\[[^\]]+\]|[^/:?\s]*)(?::(\d+))?/i

const databaseCall = (program: string, args: readonly string[], { port, portOptions, query, passwords, defaultHost }: Database): ToolCall | null => {
  if (args.includes('--nodb')) return null
  const url = args.find(arg => DATABASE_URL.test(arg)) ?? args.map(arg => /^(?:--(?:dbname|uri)=|-d)(.+:\/\/.+)$/.exec(arg)?.[1]).find(found => found !== undefined)
  const [, urlHost, urlPort] = DATABASE_URL.exec(url ?? '') ?? []
  // Without a host it goes over a socket file or by the environment: nothing here says where.
  const host = urlHost ?? valueOf(args, ['-h', '--host']) ?? defaultHost
  if (host === undefined || host === '' || host.startsWith('/')) return null
  const secret = valueOf(args, passwords)
  return callOf(program, args, {
    service: shownHost(host, urlPort ?? valueOf(args, portOptions) ?? port), place: placeOfHost(host), url: url ?? '',
    label: queryLabel(valueOf(args, query) ?? program), secrets: secret === undefined || secret.startsWith('-') ? [] : [secret],
  })
}

/** Where an image is kept: the part before its first slash when that is a host, else Docker Hub. */
const registryOf = (image: string | undefined): string => {
  const first = image?.includes('/') === true ? image.split('/')[0] ?? '' : ''
  return /[.:]|^localhost$/.test(first) ? first : 'Docker Hub'
}

const DOCKER_VALUES = /^(?:-[cHupf]|--(?:context|host|username|password|platform|file|project-name|env-file|profile))$/
const dockerCall = (program: string, args: readonly string[]): ToolCall | null => {
  const words = wordsOf(args, DOCKER_VALUES)
  const [verb = '', next] = words
  const label = shownWords(args, DOCKER_VALUES).join(' ')
  if (verb === 'compose' && (next === 'pull' || next === 'push')) return callOf(program, args, { service: 'image registry', label, verb })
  if (!/^(?:pull|push|login|search)$/.test(verb)) return null
  const service = verb === 'login' ? next ?? 'Docker Hub' : verb === 'search' ? 'Docker Hub' : registryOf(next)
  const password = verb === 'login' ? valueOf(args, ['-p', '--password']) : undefined
  return callOf(program, args, { service, place: placeOfHost(service), label, verb, secrets: password === undefined ? [] : [password] })
}

const AWS_VALUES = /^--(?:profile|region|output|query|endpoint-url|cli-read-timeout|cli-connect-timeout|color|ca-bundle)$/
const awsCall = (args: readonly string[]): ToolCall | null => {
  const words = shownWords(args, AWS_VALUES)
  const [service = '', action = '', ...rest] = words
  if (service === '' || service === 'help' || action === 'help' || (service === 'configure' && action !== 'sso')) return null
  // Only s3's arguments stand without an option; elsewhere a plain word is some option's value.
  return callOf('aws', args, { service: `aws ${service}`, label: [service, action, ...(service === 's3' ? rest : [])].join(' ') })
}

const hostCall = (program: string, args: readonly string[]): ToolCall | null => {
  if (/^(?:nc|ncat)$/.test(program) && args.some(arg => /^-[a-zA-Z]*[lU]/.test(arg))) return null
  const [host, port = ''] = wordsOf(args, /^-[cWwtiIsmMpqG]$/)
  return host === undefined ? null : callOf(program, args, { service: shownHost(withoutUser(host), port), place: placeOfHost(host), label: program })
}

const claudeCall = (args: readonly string[]): ToolCall | null =>
  args.includes('-p') || args.includes('--print') ? callOf('claude', args, { service: 'claude', label: 'a prompt of its own' }) : null

const serviceCall = (program: string, args: readonly string[]): ToolCall | null => {
  const tool = Object.hasOwn(SERVICE_TOOLS, program) ? SERVICE_TOOLS[program] : undefined
  if (tool === undefined || args.some(arg => tool.offline?.test(arg) === true) || (args.includes('-h') && tool.values?.test('-h') !== true)) return null
  const label = wordsOf(args, tool.values).join(' ')
  if (!tool.remote.test(label) || (label === '' && args.some(arg => /^-(?:v|V|-version)$/.test(arg)))) return null
  if (program === 'wrangler' && WRANGLER_LOCAL.test(label) && !args.includes('--remote')) return null
  const shown = shownWords(args, tool.values).join(' ')
  return callOf(program, args, { service: tool.service, isSecretPrinted: SECRET_PRINTED.test(`${program} ${label}`), label: shown === '' ? program : withoutValues(shown), ...(label === '' ? {} : { verb: label.split(' ')[0] ?? '' }), ...(tool.method === undefined ? {} : { method: tool.method }), ...(tool.place === undefined ? {} : { place: tool.place }) })
}

const HOST_TOOLS: ReadonlySet<string> = new Set(['ping', 'nc', 'ncat', 'telnet', 'traceroute'])
const OTHER_TOOLS: readonly string[] = ['ssh', 'scp', 'sftp', 'rsync', 'docker', 'podman', 'aws', 'claude', ...HOST_TOOLS, ...Object.keys(DATABASES)]

/** A quick look for any of these tools in a command, before it is read in full. */
export const NAMES_TOOL = new RegExp(`(?:^|[^\\w.-])(?:${[...Object.keys(SERVICE_TOOLS), ...OTHER_TOOLS].join('|')})(?![\\w-])`)

/** The call a tool's command makes, or null when it stays on this machine or cannot be told to leave it. */
export const toolCall = (program: string, args: readonly string[]): ToolCall | null => {
  if (args.includes('--help') || /^(?:-v|-V|--version)$/.test(args[0] ?? '')) return null
  if (program === 'ssh' || program === 'sftp') return sshCall(program, args)
  if (program === 'scp' || program === 'rsync') return copyCall(program, args)
  if (program === 'docker' || program === 'podman') return dockerCall(program, args)
  if (program === 'aws') return awsCall(args)
  if (program === 'claude') return claudeCall(args)
  if (HOST_TOOLS.has(program)) return hostCall(program, args)
  const database = Object.hasOwn(DATABASES, program) ? DATABASES[program] : undefined
  return database === undefined ? serviceCall(program, args) : databaseCall(program, args, database)
}
