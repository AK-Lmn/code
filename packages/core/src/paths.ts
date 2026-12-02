// Path containment, secret-path deny list and best-effort redaction (ADR-117). Pure + fs only.
import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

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
export function realpathOfExisting(p: string): string {
  let cur = resolve(p)
  const tail: string[] = []
  for (;;) {
    try {
      return join(realpathSync(cur), ...tail)
    } catch (e) {
      if (isDanglingLink(cur)) throw new PathError('escape', `dangling symlink: ${cur}`)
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

// Secret-path deny list (ADR-117). Checks every segment of the real path.
export function isSecretPath(p: string): boolean {
  const segs = p.split(sep).filter(Boolean)
  const base = segs[segs.length - 1] ?? ''
  if (/\.pem$/.test(base) || /^id_rsa/.test(base)) return true
  return segs.some((seg, i) => {
    if (/^\.env(\.|$)/.test(seg)) return true
    if (['.ssh', '.aws', '.netrc', '.npmrc'].includes(seg)) return true
    if (seg === '.config' && segs[i + 1] === 'gh') return true
    return seg === 'Library' && segs[i + 1] === 'Keychains'
  })
}

// Resolve target (absolute, or relative to root) to its real path, or throw PathError.
// Rejects escapes from root, paths into appDataDir, and secret paths.
export function resolveInProject(root: string, target: string, appDataDir?: string): string {
  const realRoot = realpathSync(resolve(root))
  const real = realpathOfExisting(resolve(realRoot, target))
  if (!isInside(realRoot, real)) throw new PathError('escape', `path escapes project root: ${target}`)
  if (appDataDir && isInside(realpathOfExisting(appDataDir), real)) {
    throw new PathError('app-data', `path is inside the app data dir: ${target}`)
  }
  if (isSecretPath(real)) throw new PathError('secret', `path is on the secret deny list: ${target}`)
  return real
}

// Best-effort masking of known key shapes and the exact stored key (ADR-117). Not a control.
const SECRET_SHAPES: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /\bfi-[A-Za-z0-9_-]{16,}/g,
]

export function redact(text: string, key: string | null = null): string {
  let out = key ? text.split(key).join('[redacted]') : text
  for (const shape of SECRET_SHAPES) out = out.replace(shape, '[redacted]')
  return out
}
