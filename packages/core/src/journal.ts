import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Pre-image journal for write_file and edit_file, and the append-only decision log (ADR-118).
// Both live in the app data dir. Only this module writes them; tools never get a handle.

export type Entry = {
  key: string // `${task}:${call}`
  path: string // absolute path the call writes
  preHash: string | null // null: the file did not exist before the write
  preImage: string // base64 bytes before the write ('' when the file did not exist)
  postHash: string | null // null until the write is known to have landed
}

export class UndoRefused extends Error {}

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const jdir = (dir: string) => join(dir, 'journal')
const entryFile = (dir: string, key: string) => join(jdir(dir), `${sha(key).slice(0, 40)}.json`)
const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'

function readBytes(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch (e) {
    if (isMissing(e)) return null
    throw e
  }
}

const hashFile = (path: string) => {
  const bytes = readBytes(path)
  return bytes ? sha(bytes) : null
}

// Tmp file in the target's own dir, then rename: rename is atomic on one filesystem.
export function writeAtomic(path: string, data: Buffer | string): void {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, data)
    renameSync(tmp, path)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

function saveEntry(dir: string, e: Entry): void {
  mkdirSync(jdir(dir), { recursive: true, mode: 0o700 })
  writeAtomic(entryFile(dir, e.key), JSON.stringify(e))
}

function mustLoad(dir: string, key: string): Entry {
  const bytes = readBytes(entryFile(dir, key))
  if (!bytes) throw new Error(`no journal entry for ${key}`)
  return JSON.parse(bytes.toString('utf8')) as Entry
}

// Step 1 of a journaled write: the pre-image is on disk before the target is touched.
export function beginWrite(dir: string, key: string, path: string): Entry {
  if (readBytes(entryFile(dir, key))) throw new Error(`journal already has an entry for ${key}`)
  const before = readBytes(path)
  const entry: Entry = {
    key,
    path,
    preHash: before ? sha(before) : null,
    preImage: before ? before.toString('base64') : '',
    postHash: null,
  }
  saveEntry(dir, entry)
  return entry
}

// Step 2: record the post-image hash once the write has landed.
export function endWrite(dir: string, key: string): Entry {
  const e = mustLoad(dir, key)
  e.postHash = hashFile(e.path)
  saveEntry(dir, e)
  return e
}

// The write path used by write_file and edit_file: journal, write atomically, record post-image.
export function journaledWrite(dir: string, key: string, path: string, data: Buffer | string): void {
  beginWrite(dir, key, path)
  writeAtomic(path, data)
  endWrite(dir, key)
}

// Restores the pre-image byte for byte. Refuses if the file changed since the write, or if the write never completed.
export function undo(dir: string, key: string): void {
  const e = mustLoad(dir, key)
  if (e.postHash === null) throw new UndoRefused(`write ${key} did not complete; run recover() first`)
  if (hashFile(e.path) !== e.postHash) throw new UndoRefused(`${e.path} changed since the write`)
  if (e.preHash === null) rmSync(e.path, { force: true })
  else writeAtomic(e.path, Buffer.from(e.preImage, 'base64'))
  rmSync(entryFile(dir, key), { force: true })
}

// After a crash: entries with no post-hash either never landed (dropped) or landed (post-hash recorded).
// Leftover .tmp files in the journal dir are removed. Returns the keys that were settled.
export function recover(dir: string): string[] {
  if (!existsSync(jdir(dir))) return []
  const settled: string[] = []
  for (const name of readdirSync(jdir(dir))) {
    const file = join(jdir(dir), name)
    if (name.endsWith('.tmp')) {
      rmSync(file, { force: true })
      continue
    }
    const e = JSON.parse(readFileSync(file, 'utf8')) as Entry
    if (e.postHash !== null) continue
    if (hashFile(e.path) === e.preHash) rmSync(file, { force: true })
    else saveEntry(dir, { ...e, postHash: hashFile(e.path) })
    settled.push(e.key)
  }
  return settled
}

// Decision log: one JSON object per line, sequence numbers from 1, never rewritten.

export type LogLine = { seq: number; ts: string; type: string; payload: unknown; payloadSha256: string }

const LOG = 'decisions.jsonl'

// Canonical JSON (sorted keys) so the same payload always hashes the same, whatever its key order.
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v !== null && typeof v === 'object') {
    const obj = v as Record<string, unknown>
    const keys = Object.keys(obj).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

export const payloadSha256 = (payload: unknown) => sha(canonical(payload))

export function readDecisions(dir: string): LogLine[] {
  const bytes = readBytes(join(dir, LOG))
  if (!bytes) return []
  return bytes
    .toString('utf8')
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as LogLine)
}

// The only writer of the decision log. Callers pass an event type and payload; seq, time and hash are set here.
export function appendDecision(dir: string, type: string, payload: unknown): LogLine {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const seq = (readDecisions(dir).at(-1)?.seq ?? 0) + 1
  const line: LogLine = { seq, ts: new Date().toISOString(), type, payload, payloadSha256: payloadSha256(payload) }
  appendFileSync(join(dir, LOG), `${JSON.stringify(line)}\n`, { mode: 0o600 })
  return line
}
