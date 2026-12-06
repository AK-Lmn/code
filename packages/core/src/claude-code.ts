// The adapter for the unmodified Claude Code program as an outside coding agent (ADR-125). The connector file defines
// the login (models, protocol, minimum version). Everything that decides what runs is here, not in that file: the
// command line, the environment, the tool list, and the verdict on each tool call. No process or network is touched.
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import type { Mode } from './gate'
import { isSecretPath, resolveInProject } from './paths'

export const PROTOCOL = 'claude-stream-json'

export interface AgentDefinition {
  models: readonly string[]
  minVersion: string
  signIn: string
}

/** Reads the connector file. Throws on anything this adapter does not understand, so a bad copy never runs. */
export function readDefinition(raw: unknown): AgentDefinition {
  const d = (raw ?? {}) as {
    service?: unknown
    login?: { models?: { id?: unknown }[] }
    agent?: { protocol?: unknown; minVersion?: unknown; signIn?: unknown }
    capabilities?: { id?: unknown; uses?: unknown }[]
  }
  const models = (d.login?.models ?? []).map((m) => String(m.id ?? ''))
  const bad = (what: string): never => {
    throw new Error(`claude-local connector: ${what}`)
  }
  if (d.service !== 'claude-local') bad('wrong service')
  // A model id goes on the command line, so it must never look like a flag.
  if (models.length === 0 || !models.every((m) => /^[a-z0-9][\w.-]{0,60}$/i.test(m))) bad('bad model list')
  if (d.agent?.protocol !== PROTOCOL) bad('unknown agent protocol')
  const minVersion = String(d.agent?.minVersion ?? '')
  if (!/^\d+\.\d+\.\d+$/.test(minVersion)) bad('bad minimum version')
  if (!d.capabilities?.some((c) => c.id === 'code' && c.uses === 'agent')) bad('no code capability')
  return { models, minVersion, signIn: String(d.agent?.signIn ?? 'claude auth login') }
}

export function versionAtLeast(found: string, min: string): boolean {
  const parts = /(\d+)\.(\d+)\.(\d+)/.exec(found)
  if (!parts) return false
  const want = min.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const have = Number(parts[i + 1])
    if (have !== want[i]) return have > want[i]
  }
  return true
}

export const TOOLS_BY_MODE: Record<Mode, readonly string[]> = {
  plan: ['Read', 'Glob', 'Grep'],
  ask: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'],
}

/** What `system/init` calls the permission mode: Manual arrives as "default". */
export const INIT_MODE: Record<Mode, string> = { plan: 'plan', ask: 'default' }

// An allow-list: nothing else is inherited, so an ANTHROPIC_* key or an outer Claude session's settings never reach it.
const KEEP_ENV = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM']

export function claudeEnv(source: Record<string, string | undefined>, path: string, hookToken?: string): Record<string, string> {
  const env: Record<string, string> = {
    PATH: path,
    CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    DISABLE_AUTOUPDATER: '1',
  }
  for (const name of KEEP_ENV) if (source[name] !== undefined) env[name] = source[name] as string
  if (hookToken !== undefined) env.FLISK_HOOK_TOKEN = hookToken
  return env
}

// A second layer under the hook, mirroring isSecretPath: a Grep over a folder cannot be filtered by the hook.
const SECRET_FILES = [
  '.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', '*.jks', '*.keystore', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*',
  '.pypirc', '.htpasswd', '.my.cnf', '.dockercfg', '.s3cfg', '.netrc', '.npmrc', '.git-credentials', '.pgpass', '.claude.json',
  '.docker/config.json', '.claude/.credentials.json',
]
const SECRET_DIRS = ['.env', '.env.*', '.ssh', '.aws', '.gnupg', '.kube', '.azure', '.flisk-ai-bridge', '.config/gh', '.config/gcloud', 'Library/Keychains', '.git']
export const DENY_RULES: readonly string[] = [...SECRET_FILES.map((f) => `Read(**/${f})`), ...SECRET_DIRS.map((d) => `Read(**/${d}/**)`)]

export interface ArgsInput {
  model: string
  mode: Mode
  settingsPath: string
  sessionId: string
  resume: boolean
}

/** The whole command line. The prompt goes on stdin. There is no permission-skipping flag or mode, ever. */
export function claudeArgs(a: ArgsInput): string[] {
  return [
    '-p', '--model', a.model, '--output-format', 'stream-json', '--verbose',
    '--restricted', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--permission-prompts', 'none',
    '--permission-mode', a.mode === 'plan' ? 'plan' : 'manual', '--tools', TOOLS_BY_MODE[a.mode].join(','),
    '--settings', a.settingsPath,
    '--disallowedTools', ...DENY_RULES,
    // Last, because --disallowedTools takes a list.
    a.resume ? '--resume' : '--session-id', a.sessionId,
  ]
}

/** Longer than the 10 minute approval card, so a card never outlives the request that waits for it. */
export const HOOK_TIMEOUT_SECONDS = 660

/** Per-run settings. They hold no secret: the token comes from the environment of the claude process. */
export function hookSettings(port: number) {
  const hook = (path: string) => ({
    type: 'http',
    url: `http://127.0.0.1:${port}${path}`,
    timeout: HOOK_TIMEOUT_SECONDS,
    headers: { Authorization: 'Bearer $FLISK_HOOK_TOKEN' },
    allowedEnvVars: ['FLISK_HOOK_TOKEN'],
    onFailure: 'block', // without this a failing hook does not block
  })
  return { hooks: { PreToolUse: [{ matcher: '*', hooks: [hook('/pre')] }], UserPromptSubmit: [{ hooks: [hook('/prompt')] }] } }
}

/** Why a `system/init` event cannot be trusted, or null. */
export function checkInit(init: Record<string, unknown>, mode: Mode): string | null {
  const tools = Array.isArray(init.tools) ? init.tools.map(String) : null
  // EndConversation cannot be removed with --tools. It touches nothing.
  const extra = tools?.find((t) => t !== 'EndConversation' && !TOOLS_BY_MODE[mode].includes(t))
  if (!tools || extra) return `Claude Code offered a tool that was not asked for${extra ? `: ${extra.slice(0, 60)}` : ''}`
  if (!Array.isArray(init.mcp_servers) || init.mcp_servers.length > 0) return 'Claude Code loaded an MCP server'
  if (init.permissionMode !== INIT_MODE[mode]) return 'Claude Code started in a different permission mode'
  const plugins = (Array.isArray(init.plugins) ? init.plugins : []) as { source?: unknown }[]
  if (!plugins.every((p) => String(p?.source ?? '').endsWith('@builtin'))) return 'Claude Code loaded a plugin that is not built in'
  return null
}

export interface Where {
  root: string
  dataDir: string
  mode: Mode
  /** Longest argument the approval page shows in full. */
  maxChars: number
}

export type CardArgs = Record<string, string | number | boolean>

export type Verdict =
  | { kind: 'allow'; target: string }
  | { kind: 'deny'; reason: string }
  | { kind: 'card'; target: string; args: CardArgs; write?: { path: string; after: string | undefined } }

// Every argument a tool may carry. Anything else (dangerouslyDisableSandbox, run_in_background, a future flag) is refused.
const KEYS: Record<string, readonly string[]> = {
  Read: ['file_path', 'offset', 'limit', 'pages'],
  Glob: ['pattern', 'path'],
  Grep: ['pattern', 'path', 'glob', 'output_mode', '-A', '-B', '-C', '-n', '-i', '-o', 'type', 'head_limit', 'offset', 'multiline', 'context'],
  Edit: ['file_path', 'old_string', 'new_string', 'replace_all'],
  Write: ['file_path', 'content'],
  Bash: ['command', 'description', 'timeout'],
}

// Folders and files an agent must not write: git metadata, CI workflows, and Claude's own configuration.
const PROTECTED = ['.git', '.github', '.claude', '.mcp.json']

const deny = (reason: string): Verdict => ({ kind: 'deny', reason })

// Claude Code trims a path and reads a leading "~" as HOME, which would not be the path judged here.
const notPlain = (path: string): boolean => path !== path.trim() || path.startsWith('~')

// A search pattern can leave the folder on its own, whatever `path` says.
const leavesFolder = (glob: string): boolean => /\\/.test(glob) || /(^|[{,])\s*[/~]/.test(glob) || /(^|[/{,])\s*\.\.\s*($|[/},])/.test(glob)

// What the file will hold after an Edit, for crash recovery. Undefined when it cannot be predicted.
function editResult(path: string, from: string, to: string, all: boolean): string | undefined {
  let before: string
  try {
    before = readFileSync(path, 'utf8')
  } catch {
    return from === '' ? to : undefined
  }
  if (from === '') return before === '' ? to : undefined
  const parts = before.split(from)
  return parts.length < 2 || (!all && parts.length > 2) ? undefined : parts.join(to)
}

function judge(tool: string, input: Record<string, unknown>, w: Where): Verdict {
  const allowedKeys = Object.hasOwn(KEYS, tool) ? KEYS[tool] : null
  if (!allowedKeys || !TOOLS_BY_MODE[w.mode].includes(tool)) return deny(`${tool.slice(0, 60)} is not allowed in ${w.mode} mode`)
  const extra = Object.keys(input).filter((k) => !allowedKeys.includes(k))
  if (extra.length > 0) return deny(`unsupported argument: ${extra.join(', ').slice(0, 120)}`)
  const text = (key: string): string | null => (typeof input[key] === 'string' ? (input[key] as string) : null)
  for (const key of tool === 'Glob' || tool === 'Grep' ? ['path'] : ['file_path']) {
    if (notPlain(text(key) ?? '')) return deny(`${key} must be a plain path: no leading "~" and no space around it`)
  }
  const realRoot = realpathSync(resolve(w.root))
  const inProject = (p: string) => resolveInProject(realRoot, p, w.dataDir)
  const shown = (real: string) => relative(realRoot, real) || '.'

  if (tool === 'Read') {
    const file = text('file_path')
    return file === null ? deny('file_path is required') : { kind: 'allow', target: shown(inProject(file)) }
  }
  if (tool === 'Glob' || tool === 'Grep') {
    const pattern = text('pattern')
    if (pattern === null) return deny('pattern is required')
    for (const key of tool === 'Glob' ? ['pattern'] : ['glob']) {
      if (input[key] === undefined) continue
      const glob = text(key)
      if (glob === null || leavesFolder(glob) || isSecretPath(glob)) return deny(`${key} must stay inside the project and away from secret files`)
    }
    if (input.path !== undefined && text('path') === null) return deny('path must be text')
    return { kind: 'allow', target: `${pattern.slice(0, 200)} in ${shown(inProject(text('path') ?? '.'))}` }
  }
  if (Object.values(input).some((v) => typeof v === 'string' && v.length > w.maxChars)) {
    return deny(`too long to show on the approval page (over ${w.maxChars} characters); split it into smaller steps`)
  }
  if (tool === 'Bash') {
    const command = text('command')
    if (!command) return deny('command is required')
    const args: CardArgs = { command }
    if (typeof input.timeout === 'number') args.timeout = input.timeout
    else if (input.timeout !== undefined) return deny('timeout must be a number')
    if (typeof input.description === 'string') args.description = input.description
    return { kind: 'card', target: command, args }
  }
  const file = text('file_path')
  if (file === null) return deny('file_path is required')
  const real = inProject(file)
  const rel = shown(real)
  if (rel.split(sep).some((s) => PROTECTED.includes(s.toLowerCase()))) return deny(`${rel} is protected: change it yourself`)
  // A write through a link may replace the link instead of the file, which undo could not restore.
  if (lstatSync(resolve(realRoot, file), { throwIfNoEntry: false })?.isSymbolicLink()) return deny(`${file} is a symbolic link; use ${rel}`)
  if (tool === 'Write') {
    const content = text('content')
    if (content === null) return deny('content is required')
    return { kind: 'card', target: rel, args: { path: rel, content }, write: { path: real, after: content } }
  }
  const from = text('old_string')
  const to = text('new_string')
  if (from === null || to === null) return deny('old_string and new_string are required')
  if (input.replace_all !== undefined && typeof input.replace_all !== 'boolean') return deny('replace_all must be true or false')
  const all = input.replace_all === true
  return { kind: 'card', target: rel, args: { path: rel, old: from, new: to, replace_all: all }, write: { path: real, after: editResult(real, from, to, all) } }
}

/** The verdict on one tool call. Any failure to judge is a refusal. */
export function decide(tool: string, input: unknown, w: Where): Verdict {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return deny('the arguments are not an object')
  try {
    return judge(tool, input as Record<string, unknown>, w)
  } catch (e) {
    return deny(e instanceof Error ? e.message : 'could not check the call')
  }
}

const VERB: Record<string, string> = { Read: 'Read', Glob: 'Explored', Grep: 'Explored', Edit: 'Updated', Write: 'Wrote', Bash: 'Ran' }

/** One transcript line for a tool call, in the words the UI groups by. `refused` says why a call never ran. */
export function toolLine(tool: string, input: unknown, root: string, refused?: string): string {
  const a = (input ?? {}) as Record<string, unknown>
  const raw = String(a.command ?? a.file_path ?? a.pattern ?? '')
  const prefix = `${resolve(root)}${sep}`
  const target = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw
  const what = target.replace(/\s+/g, ' ').slice(0, 200)
  if (refused !== undefined) return `Not done: ${`${tool} ${what}`.trim()} (${refused.replace(/\s+/g, ' ').slice(0, 200)})`
  return `${VERB[tool] ?? tool} ${what}`.trim()
}
