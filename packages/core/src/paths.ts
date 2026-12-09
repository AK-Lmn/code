// Path containment, secret-path deny list and best-effort redaction (ADR-117). Pure + fs only.
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { redact as unifiedRedact } from './redact'

export type PathErrorCode = 'escape' | 'app-data' | 'secret'

export class PathError extends Error {
  constructor(
    readonly code: PathErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'PathError'
  }
}

// True when p is dir itself or lies under it. Both arguments must already be real paths.
export function isInside(dir: string, p: string): boolean {
  const rel = relative(dir, p)
  if (rel === '') return true
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

// Real path of the nearest existing ancestor, with the missing tail appended.
// Symlinks in existing parts are resolved, so a link pointing outside is seen as outside.
export function realpathOfExisting(p: string, target: string = p): string {
  let cur = resolve(p)
  const tail: string[] = []
  for (;;) {
    try {
      return join(realpathSync(cur), ...tail)
    } catch (e) {
      if (isDanglingLink(cur)) throw new PathError('escape', `dangling symlink: ${target}`)
      const parent = dirname(cur)
      if (parent === cur) throw e
      tail.unshift(basename(cur))
      cur = parent
    }
  }
}

function isDanglingLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

// Plaintext credential files that the auto-run read tools must never return.
const PLAIN_CREDENTIAL_FILES = new Set(['.pypirc', '.htpasswd', '.my.cnf', '.dockercfg', '.s3cfg', '.claude.json'])

// Secret-path deny list (ADR-117). Checks every segment of the real path.
// Matching is case-insensitive: the default APFS volume on darwin is case-insensitive,
// so '.ENV' and '.env' name the same file.
export function isSecretPath(p: string): boolean {
  const segs = p.split(sep).filter(Boolean).map((s) => s.toLowerCase())
  const base = segs[segs.length - 1] ?? ''
  if (/\.(pem|key|p12|pfx|jks|keystore)$/.test(base) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(base)) return true
  if (PLAIN_CREDENTIAL_FILES.has(base)) return true
  return segs.some((seg, i) => {
    if (/^\.env(\.|$)/.test(seg)) return true
    if (['.ssh', '.aws', '.netrc', '.npmrc', '.git-credentials', '.pgpass', '.gnupg', '.kube', '.azure', '.flisk-ai-bridge'].includes(seg)) {
      return true
    }
    if (seg === '.docker' && segs[i + 1] === 'config.json') return true
    if (seg === '.claude' && segs[i + 1] === '.credentials.json') return true
    if (seg === '.config' && (segs[i + 1] === 'gh' || segs[i + 1] === 'gcloud')) return true
    return seg === 'library' && segs[i + 1] === 'keychains'
  })
}

// Resolve target (absolute, or relative to root) to its real path, or throw PathError.
// Rejects escapes from root, paths into appDataDir, and secret paths.
export function resolveInProject(root: string, target: string, appDataDir?: string): string {
  const realRoot = realpathSync(resolve(root))
  const real = realpathOfExisting(resolve(realRoot, target), target)
  if (!isInside(realRoot, real)) throw new PathError('escape', `path escapes project root: ${target}`)
  // A task's worktree lives in <appDataDir>/worktrees (ADR-146): a root there reads and writes its own files.
  if (appDataDir && isInside(realpathOfExisting(appDataDir), real) && !isInside(join(realpathOfExisting(appDataDir), 'worktrees'), realRoot)) {
    throw new PathError('app-data', `path is inside the app data dir: ${target}`)
  }
  if (isSecretPath(real)) throw new PathError('secret', `path is on the secret deny list: ${target}`)
  // Git metadata (.git/config can hold URL userinfo or auth headers). Checked relative to the root,
  // so a project that happens to live under a directory named .git still works.
  if (relative(realRoot, real).split(sep).some((s) => s.toLowerCase() === '.git')) {
    throw new PathError('secret', `protected: path is inside the .git directory: ${target}`)
  }
  return real
}

// Resolve a read target that may also live in one of the folders opened for this task besides the project:
// the folder of a local skill the person loaded (ADR-140). Every root keeps the secret, app-data and .git
// refusals. A refusal other than an escape (a secret path) is final; it never falls through to the next root.
export function resolveInRoots(
  root: string,
  target: string,
  extraRoots: readonly string[] = [],
  appDataDir?: string,
): { real: string; root: string } {
  const asUnder = resolve(root, target)
  let escaped: PathError | null = null
  for (const candidate of [root, ...extraRoots]) {
    if (candidate !== root && !existsSync(candidate)) continue
    try {
      return { real: resolveInProject(candidate, asUnder, appDataDir), root: candidate }
    } catch (e) {
      if (!(e instanceof PathError)) throw e
      if (e.code !== 'escape') throw e
      escaped ??= e
    }
  }
  throw escaped ?? new PathError('escape', `path escapes project root: ${target}`)
}

// Best-effort redaction (ADR-117). Delegates to the unified redact in redact.ts; the single key argument is kept for callers.
export function redact(text: string, key: string | null = null): string {
  return unifiedRedact(text, key ? [key] : [])
}
