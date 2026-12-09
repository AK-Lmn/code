// Pasted screenshots kept on disk (ADR-141, item 7): <dataDir>/images/<task>/<id>, owner-only. The thread keeps
// only { id, name, mediaType } per image, never bytes; the journal and logs never see them.
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ImagePart } from '../../packages/core/src/provider'

/** What a message row keeps of an image. */
export interface Pic { id: string; name: string; mediaType: string }

export const TASK_IMAGE_BYTES = 50 * 1024 * 1024
export const ALL_IMAGE_BYTES = 500 * 1024 * 1024

const TASK = /^[\w-]{1,64}$/
const ID = /^[a-f0-9]{32}$/
const root = (dataDir: string) => join(dataDir, 'images')
const dirOf = (dataDir: string, task: string) => join(root(dataDir), task)

function files(dir: string): { path: string; size: number; at: number }[] {
  try {
    return readdirSync(dir).filter((n) => ID.test(n)).flatMap((n) => {
      const s = statSync(join(dir, n), { throwIfNoEntry: false })
      return s?.isFile() ? [{ path: join(dir, n), size: s.size, at: s.mtimeMs }] : []
    })
  } catch {
    return []
  }
}

// Deletes the oldest files until the total fits. `keep` is never deleted (the images just saved).
function trim(list: { path: string; size: number; at: number }[], cap: number, keep: Set<string>): void {
  let total = list.reduce((n, f) => n + f.size, 0)
  for (const f of list.sort((a, b) => a.at - b.at)) {
    if (total <= cap) return
    if (keep.has(f.path)) continue
    rmSync(f.path, { force: true })
    total -= f.size
  }
}

/** Saves the bytes of one turn's images. Oldest images of the task, then of all tasks, go first when a cap is passed. */
export function saveImages(dataDir: string, task: string, images: readonly ImagePart[]): Pic[] {
  if (!TASK.test(task) || !images.length) return []
  const dir = dirOf(dataDir, task)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const kept = new Set<string>()
  const pics = images.map((i) => {
    const id = randomBytes(16).toString('hex')
    writeFileSync(join(dir, id), Buffer.from(i.base64, 'base64'), { mode: 0o600 })
    kept.add(join(dir, id))
    return { id, name: i.name, mediaType: i.mediaType }
  })
  trim(files(dir), TASK_IMAGE_BYTES, kept)
  try {
    trim(readdirSync(root(dataDir)).filter((t) => TASK.test(t)).flatMap((t) => files(dirOf(dataDir, t))), ALL_IMAGE_BYTES, kept)
  } catch {}
  return pics
}

/** The bytes of one saved image, or null. The id must be 32 hex characters, so no path can be built from it. */
export function readImage(dataDir: string, task: string, id: string): Uint8Array | null {
  if (!TASK.test(task) || !ID.test(id)) return null
  try {
    return readFileSync(join(dirOf(dataDir, task), id))
  } catch {
    return null
  }
}

/** A fork keeps the pictures of the messages it carries. */
export function copyImages(dataDir: string, from: string, to: string, pics: readonly Pic[]): void {
  if (!TASK.test(from) || !TASK.test(to) || from === to) return
  for (const p of pics) {
    if (!ID.test(p.id)) continue
    try {
      mkdirSync(dirOf(dataDir, to), { recursive: true, mode: 0o700 })
      cpSync(join(dirOf(dataDir, from), p.id), join(dirOf(dataDir, to), p.id))
    } catch {}
  }
}

export function deleteImages(dataDir: string, task: string): void {
  if (TASK.test(task)) rmSync(dirOf(dataDir, task), { recursive: true, force: true })
}
