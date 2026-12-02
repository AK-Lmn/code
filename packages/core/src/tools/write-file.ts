// write_file adapter: creates or overwrites a whole file inside the project root.
// Targets resolve through paths.ts (containment, secret deny, app-data refusal). Every mutation goes
// through journal.ts journaledWrite, so undo restores the prior bytes (ADR-118).
import { mkdirSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { journaledWrite } from '../journal'
import { PathError, resolveInProject } from '../paths'

export const MAX_CONTENT_BYTES = 256 * 1024

export type ToolCtx = { root: string; dataDir: string }

export type ToolResult = { ok: true; path: string; bytes: number } | { ok: false; error: string }

export type WriteInput = { key: string; path: string; content: string }

export const fail = (e: unknown): ToolResult => {
  if (e instanceof PathError) return { ok: false, error: `${e.code}: ${e.message}` }
  return { ok: false, error: e instanceof Error ? e.message : String(e) }
}

export function writeFile(ctx: ToolCtx, input: WriteInput): ToolResult {
  if (typeof input.path !== 'string' || input.path.length === 0) return { ok: false, error: 'path must be a non-empty string' }
  if (typeof input.content !== 'string') return { ok: false, error: 'content must be a string' }
  const bytes = Buffer.byteLength(input.content, 'utf8')
  if (bytes > MAX_CONTENT_BYTES) {
    return { ok: false, error: `content is ${bytes} bytes; the cap is ${MAX_CONTENT_BYTES}` }
  }
  try {
    const real = resolveInProject(ctx.root, input.path, ctx.dataDir)
    if (isDirectory(real)) return { ok: false, error: `path is a directory: ${input.path}` }
    mkdirSync(dirname(real), { recursive: true })
    journaledWrite(ctx.dataDir, input.key, real, input.content)
    return { ok: true, path: real, bytes }
  } catch (e) {
    return fail(e)
  }
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}
