// git_read: the only path from the agent to git for reads (ADR-116, plan section 10).
// A closed argv builder (no model-supplied -c, env or config), forced config that stops
// repo-controlled execution, and a refusal when the repo's own config sets an execution key.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { childEnv } from './env'

export type ReadCall = { sub: string; flags?: string[]; revs?: string[]; paths?: string[] }
export type Scan = { refuse: string[]; sensitive: string[] }
export type GitReadResult =
  | { ok: true; stdout: string; sensitive: string[] }
  | { ok: false; reason: string; sensitive: string[] }

type SubSpec = { flags: string[]; valued: string[]; revs: boolean; paths: boolean }

const COMMON = ['--no-color', '--stat', '--numstat', '--name-only', '--name-status', '--no-patch', '-s', '--no-renames']
const SUBS: Record<string, SubSpec> = {
  status: { flags: ['-s', '--short', '-b', '--branch', '--porcelain', '--no-color'], valued: ['--porcelain=', '--untracked-files=', '--ignore-submodules='], revs: false, paths: true },
  log: { flags: [...COMMON, '--oneline', '--graph', '--decorate', '--no-decorate', '--abbrev-commit'], valued: ['--max-count=', '--format=', '--pretty=', '--date='], revs: true, paths: true },
  diff: { flags: [...COMMON, '--cached', '--staged', '--find-renames'], valued: ['--unified=', '--abbrev=', '--find-renames='], revs: true, paths: true },
  show: { flags: [...COMMON, '--oneline', '--abbrev-commit'], valued: ['--format=', '--pretty=', '--unified=', '--abbrev=', '--date='], revs: true, paths: true },
  branch: { flags: ['--show-current', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--list', '--no-color'], valued: [], revs: false, paths: false },
  'rev-parse': { flags: ['--show-toplevel', '--abbrev-ref', '--is-inside-work-tree', '--show-prefix', '--verify', '--short', '--no-color'], valued: [], revs: true, paths: false },
  'ls-files': { flags: ['--cached', '--others', '--modified', '--deleted', '--exclude-standard', '--stage', '-z'], valued: [], revs: false, paths: true },
}

// Never allowed, named so the error says why (G3).
const REFUSED = new Set(['-c', '-C', '--config-env', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--output', '--ext-diff', '--textconv'])
// Forced on every call (G1). -c keys are set by the wrapper, never by the model.
const GUARD = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.pager=cat', '-c', 'core.untrackedCache=false', '-c', 'diff.external=']
const DIFFLIKE = new Set(['diff', 'show', 'log'])
const GIT_ENV = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
const REV = /^[\w./~^@{}:-]{1,200}$/
const CORE_BAD = new Set(['fsmonitor', 'sshcommand', 'hookspath'])
const MAX_OUTPUT = 2_000_000
// Stand-in for the ADR-117 secret deny list.
const SECRET = /(^|\/)(\.env(\..*)?|\.npmrc|id_(rsa|ed25519|ecdsa)(\.pub)?|credentials(\..*)?|[^/]*\.(pem|key|p12|pfx))$/i
export const isSecretPath = (p: string): boolean => SECRET.test(p)

function checkFlag(tok: string, spec: SubSpec): string | null {
  const name = tok.includes('=') ? tok.slice(0, tok.indexOf('=') + 1) : tok
  const bare = name.replace(/=$/, '')
  if (REFUSED.has(bare)) return `refused flag: ${bare}`
  if (spec.flags.includes(tok)) return null
  if (tok.includes('=') && spec.valued.includes(name) && !tok.includes('\0')) return null
  return `flag not allowed: ${tok}`
}

// Builds the full argv for a read-only call, or says why it is refused.
export function buildArgv(call: ReadCall, secret = isSecretPath): { ok: true; argv: string[] } | { ok: false; reason: string } {
  const spec = SUBS[call.sub]
  if (!spec) return { ok: false, reason: `not a read-only subcommand: ${call.sub}` }
  const flags = call.flags ?? []
  const revs = call.revs ?? []
  const paths = call.paths ?? []
  for (const tok of flags) {
    const err = checkFlag(tok, spec)
    if (err) return { ok: false, reason: err }
  }
  if (revs.length && !spec.revs) return { ok: false, reason: `${call.sub} takes no revisions` }
  if (paths.length && !spec.paths) return { ok: false, reason: `${call.sub} takes no paths` }
  for (const rev of revs) {
    if (!REV.test(rev) || rev.startsWith('-')) return { ok: false, reason: `bad revision: ${rev}` }
    const colon = rev.indexOf(':')
    if (colon >= 0 && secret(rev.slice(colon + 1))) return { ok: false, reason: 'refused: secret path' }
  }
  for (const p of paths) {
    if (!p || p.startsWith('-') || p.includes('\0')) return { ok: false, reason: `bad path: ${p}` }
  }
  const argv = [...GUARD, call.sub]
  if (DIFFLIKE.has(call.sub)) argv.push('--no-ext-diff', '--no-textconv')
  argv.push(...flags)
  if (revs.length) argv.push('--end-of-options', ...revs)
  if (paths.length) argv.push('--', ...paths)
  return { ok: true, argv }
}

// Config keys that run code or load files. Returns what was found, empty when clean (G2).
export function configRefusals(text: string): string[] {
  const out: string[] = []
  let sec = ''
  let sub: string | null = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const head = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line)
    if (head) {
      const [name, ...rest] = head[1].toLowerCase().split('.')
      sec = name
      sub = head[2] ?? (rest.length ? rest.join('.') : null)
      if (sec === 'include' || sec === 'includeif') out.push(`[${sec}]`)
      if (sec === 'filter') out.push(`filter.${sub ?? ''}`)
      continue
    }
    const kv = /^([A-Za-z][\w-]*)\s*(=|$)/.exec(line)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    if (sec === 'core' && CORE_BAD.has(key)) out.push(`core.${key}`)
    if (sec === 'diff' && sub !== null && (key === 'textconv' || key === 'command')) out.push(`diff.${sub}.${key}`)
  }
  return out
}

// Reads .git/config (refusals) and lists execution-sensitive paths for a card (G2, section 10).
export function scanRepo(repo: string): Scan {
  const gitDir = join(repo, '.git')
  const refuse: string[] = []
  const sensitive: string[] = []
  const cfg = join(gitDir, 'config')
  if (existsSync(cfg)) {
    sensitive.push('.git/config')
    refuse.push(...configRefusals(readFileSync(cfg, 'utf8')))
  }
  if (existsSync(join(repo, '.gitattributes'))) sensitive.push('.gitattributes')
  const hooks = join(gitDir, 'hooks')
  if (existsSync(hooks)) {
    for (const h of readdirSync(hooks)) if (!h.endsWith('.sample')) sensitive.push(`.git/hooks/${h}`)
  }
  return { refuse, sensitive }
}

function runGit(cwd: string, argv: string[], timeoutMs: number): Promise<{ ok: true; stdout: string } | { ok: false; reason: string }> {
  return new Promise((resolve) => {
    const child = spawn('git', argv, { cwd, env: { ...childEnv(process.env), ...GIT_ENV }, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let size = 0
    let err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.stdout.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_OUTPUT) child.kill('SIGKILL')
      else chunks.push(c)
    })
    child.stderr.on('data', (c: Buffer) => { if (err.length < 4000) err += c.toString() })
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, reason: e.message }) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (size > MAX_OUTPUT) resolve({ ok: false, reason: 'output too large' })
      else if (code === 0) resolve({ ok: true, stdout: Buffer.concat(chunks).toString('utf8') })
      else resolve({ ok: false, reason: err.trim() || `git exited ${code}` })
    })
  })
}

// Runs one read-only git call in repo. Scans the repo config first, every time.
export async function gitRead(repo: string, call: ReadCall, timeoutMs = 10_000): Promise<GitReadResult> {
  const scan = scanRepo(repo)
  if (scan.refuse.length) return { ok: false, reason: `refused: repo config sets ${scan.refuse.join(', ')}`, sensitive: scan.sensitive }
  const built = buildArgv(call)
  if (!built.ok) return { ok: false, reason: built.reason, sensitive: scan.sensitive }
  const r = await runGit(repo, built.argv, timeoutMs)
  return r.ok ? { ok: true, stdout: r.stdout, sensitive: scan.sensitive } : { ok: false, reason: r.reason, sensitive: scan.sensitive }
}
