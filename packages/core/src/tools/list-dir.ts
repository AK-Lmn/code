// list_dir: read-only tool adapter (class R, ADR-103). Entries whose path is on the secret deny list, or that
// lie in the app data dir, are omitted (ADR-117). Symlinks are reported by name and never followed.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isInside, isSecretPath, realpathOfExisting, resolveInRoots } from '../paths'
import { ToolFailure, relPath, toFailure } from './read-file'

export const MAX_ENTRIES = 500

export type EntryType = 'file' | 'dir' | 'symlink' | 'other'

export interface DirEntry {
  name: string
  type: EntryType
}

export interface ListDirOptions {
  appDataDir?: string
  /** Folders a local skill the person loaded brought with it (ADR-140). */
  extraRoots?: readonly string[]
}

export interface ListDirOk {
  ok: true
  path: string
  entries: DirEntry[]
  truncated: boolean
}

export type ListDirResult = ListDirOk | ToolFailure

function typeOf(d: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): EntryType {
  if (d.isSymbolicLink()) return 'symlink'
  if (d.isDirectory()) return 'dir'
  if (d.isFile()) return 'file'
  return 'other'
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

export function listDirTool(root: string, target = '.', opts: ListDirOptions = {}): ListDirResult {
  try {
    const found = resolveInRoots(root, target, opts.extraRoots, opts.appDataDir)
    const real = found.real
    const appData = opts.appDataDir ? realpathOfExisting(opts.appDataDir) : null
    const visible = readdirSync(real, { withFileTypes: true })
      .filter((d) => {
        const p = join(real, d.name)
        return !isSecretPath(p) && !(appData !== null && isInside(appData, p))
      })
      .sort(byName)
    const entries = visible.slice(0, MAX_ENTRIES).map((d) => ({ name: d.name, type: typeOf(d) }))
    return { ok: true, path: found.root === root ? relPath(root, real) : real, entries, truncated: visible.length > MAX_ENTRIES }
  } catch (e) {
    return toFailure(e)
  }
}
