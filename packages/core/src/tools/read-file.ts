// read_file: read-only tool adapter (class R, ADR-103). Containment and the secret deny list come from
// paths.ts (ADR-117). The file is opened by fd with O_NOFOLLOW where the platform has it, so a link swapped
// in after resolution is refused. Results are capped in bytes and passed through best-effort redaction.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { PathError, redact, resolveInRoots } from '../paths'

export const DEFAULT_MAX_BYTES = 256 * 1024

export type ToolFailureCode = 'escape' | 'app-data' | 'secret' | 'not-found' | 'not-file' | 'not-dir' | 'invalid' | 'io'

export interface ToolFailure {
  ok: false
  code: ToolFailureCode
  error: string
}

export class ToolError extends Error {
  constructor(
    readonly code: ToolFailureCode,
    message: string,
  ) {
    super(message)
    this.name = 'ToolError'
  }
}

export interface ReadFileOptions {
  maxBytes?: number
  appDataDir?: string
  /** Folders a local skill the person loaded brought with it (ADR-140). Reads only; every rule still applies. */
  extraRoots?: readonly string[]
}

export interface ReadFileOk {
  ok: true
  path: string
  text: string
  bytes: number
  truncated: boolean
  binary?: true // set when the bytes contain NUL: text is withheld instead of decoded garbage
}

export type ReadFileResult = ReadFileOk | ToolFailure

// Maps any thrown value to a failure result. Messages are generic so absolute paths do not leak.
export function toFailure(e: unknown): ToolFailure {
  const fail = (code: ToolFailureCode, error: string): ToolFailure => ({ ok: false, code, error })
  if (e instanceof PathError || e instanceof ToolError) return fail(e.code, e.message)
  const code = (e as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT') return fail('not-found', 'no such file or directory')
  if (code === 'ENOTDIR') return fail('not-dir', 'not a directory')
  if (code === 'ELOOP') return fail('escape', 'symbolic link refused')
  if (code === 'EACCES' || code === 'EPERM') return fail('io', 'permission denied')
  return fail('io', 'read failed')
}

// Path of real relative to the real root, with '/' separators. The root itself is '.'.
export function relPath(root: string, real: string): string {
  const rel = relative(realpathSync(resolve(root)), real)
  return (rel === '' ? '.' : rel).split(sep).join('/')
}

// Reads at most maxBytes from an already-contained real path. Refuses anything that is not a regular file.
// O_NONBLOCK makes open() on a FIFO return at once instead of waiting for a writer; fstat then refuses it.
export function readCapped(real: string, maxBytes: number): { text: string; bytes: number; truncated: boolean; binary: boolean } {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const fd = openSync(real, flags)
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) throw new ToolError('not-file', 'not a regular file')
    const want = Math.min(st.size, maxBytes)
    const buf = Buffer.alloc(want)
    let off = 0
    while (off < want) {
      const n = readSync(fd, buf, off, want - off, off)
      if (n === 0) break
      off += n
    }
    const got = buf.subarray(0, off)
    // A NUL byte marks binary content (the same test git uses). Decoding it as UTF-8 would hand the model U+FFFD noise.
    const binary = got.includes(0)
    return { text: binary ? '' : got.toString('utf8'), bytes: st.size, truncated: st.size > maxBytes, binary }
  } finally {
    closeSync(fd)
  }
}

export function readFileTool(root: string, target: string, opts: ReadFileOptions = {}): ReadFileResult {
  try {
    if (typeof target !== 'string' || target === '') throw new ToolError('invalid', 'path is required')
    const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES
    if (!Number.isFinite(maxBytes) || maxBytes < 0) throw new ToolError('invalid', 'maxBytes must be a non-negative number')
    const found = resolveInRoots(root, target, opts.extraRoots, opts.appDataDir)
    const r = readCapped(found.real, Math.floor(maxBytes))
    return {
      ok: true,
      // A file in an opened folder is named by its own path: the project-relative one would point outside it.
      path: found.root === root ? relPath(root, found.real) : found.real,
      text: redact(r.text),
      bytes: r.bytes,
      truncated: r.truncated,
      ...(r.binary ? { binary: true as const } : {}),
    }
  } catch (e) {
    return toFailure(e)
  }
}
