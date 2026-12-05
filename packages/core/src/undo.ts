import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type Entry, UndoRefused, recover, undo } from './journal'

// Undo service over the pre-image journal (journal.ts). Read-only listing plus undoTask.
// Journal entries are keyed by `${task}:${call}`; a task's entries are those whose key starts with `${task}:`.

export type FileChange = { path: string; added: number; removed: number }
export type ChangeSummary = { task: string; files: FileChange[]; added: number; removed: number }
export type UndoResult =
  | { status: 'undone'; summary: ChangeSummary }
  | { status: 'refused'; reason: string; summary: ChangeSummary }

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const jdir = (dir: string) => join(dir, 'journal')

function readOptional(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

// Lines of text. A trailing newline does not start a new line.
export function lines(text: string): string[] {
  if (text === '') return []
  const parts = text.split('\n')
  if (text.endsWith('\n')) parts.pop()
  return parts
}

// Length of the longest common subsequence, two rolling rows (O(n*m) time, O(m) memory). Lines are compared as ids.
function lcsLength(a: Uint32Array, b: Uint32Array): number {
  if (a.length === 0 || b.length === 0) return 0
  let prev = new Uint32Array(b.length + 1)
  let cur = new Uint32Array(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    cur[0] = 0
    const ai = a[i - 1]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = ai === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    }
    const t = prev
    prev = cur
    cur = t
  }
  return prev[b.length]
}

// Simple line diff via longest common subsequence: added = lines only in after, removed = lines only in before.
export function lineDiff(before: string, after: string): { added: number; removed: number } {
  const a = lines(before)
  const b = lines(after)
  // Leading and trailing common lines belong to some longest common subsequence, so they are dropped before the LCS.
  let lo = 0
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++
  let hiA = a.length
  let hiB = b.length
  while (hiA > lo && hiB > lo && a[hiA - 1] === b[hiB - 1]) {
    hiA--
    hiB--
  }
  // Each distinct line gets one integer id, so the inner loop compares numbers instead of strings.
  const ids = new Map<string, number>()
  const id = (s: string) => {
    let v = ids.get(s)
    if (v === undefined) ids.set(s, (v = ids.size + 1))
    return v
  }
  const x = Uint32Array.from(a.slice(lo, hiA), id)
  const y = Uint32Array.from(b.slice(lo, hiB), id)
  const common = lcsLength(x, y)
  return { added: y.length - common, removed: x.length - common }
}

// Per-file diffs are a pure function of the two byte strings, so they are cached by their hashes. A poll of an
// unchanged task then costs a read and a hash, not a fresh LCS. Bounded: the cache is cleared when it fills.
const DIFF_CACHE_MAX = 256
const diffCache = new Map<string, { added: number; removed: number }>()
function fileDiff(before: Buffer | null, after: Buffer | null): { added: number; removed: number } {
  const key = `${before ? sha(before) : '-'}|${after ? sha(after) : '-'}`
  const hit = diffCache.get(key)
  if (hit) return hit
  const d = lineDiff(before ? before.toString('utf8') : '', after ? after.toString('utf8') : '')
  if (diffCache.size >= DIFF_CACHE_MAX) diffCache.clear()
  diffCache.set(key, d)
  return d
}

// Entries for one task, newest first: by write seq, with journal file mtime only as the tie-break for older entries.
function entriesFor(dir: string, task: string): Entry[] {
  const root = jdir(dir)
  if (!existsSync(root)) return []
  const found: { e: Entry; mtime: number }[] = []
  for (const name of readdirSync(root)) {
    if (!name.endsWith('.json')) continue
    const file = join(root, name)
    const e = JSON.parse(readFileSync(file, 'utf8')) as Entry
    if (e.key.startsWith(`${task}:`)) found.push({ e, mtime: statSync(file).mtimeMs })
  }
  return found.sort((x, y) => (y.e.seq ?? 0) - (x.e.seq ?? 0) || y.mtime - x.mtime).map((x) => x.e)
}

const preBytes = (e: Entry): Buffer | null => (e.preHash === null ? null : Buffer.from(e.preImage, 'base64'))

// Per changed path: the oldest pre-image against the current content. Unchanged paths are left out.
function summarize(task: string, entries: Entry[]): ChangeSummary {
  const oldest = new Map<string, Entry>()
  for (const e of [...entries].reverse()) if (!oldest.has(e.path)) oldest.set(e.path, e)
  const files: FileChange[] = []
  for (const e of oldest.values()) {
    const before = preBytes(e)
    const after = readOptional(e.path)
    if (before === null && after === null) continue
    if (before !== null && after !== null && before.equals(after)) continue
    const d = fileDiff(before, after)
    files.push({ path: e.path, added: d.added, removed: d.removed })
  }
  return {
    task,
    files,
    added: files.reduce((n, f) => n + f.added, 0),
    removed: files.reduce((n, f) => n + f.removed, 0),
  }
}

// Checks every entry before anything is restored, simulating the newest-first order so that
// several writes to one path are judged against the state each one left behind.
function precheck(entries: Entry[]): string | null {
  const expected = new Map<string, string | null>()
  for (const e of entries) {
    if (e.postHash === null) return `write ${e.key} did not complete; run recover() first`
    if (!expected.has(e.path)) {
      const cur = readOptional(e.path)
      expected.set(e.path, cur ? sha(cur) : null)
    }
    if (expected.get(e.path) !== e.postHash) return `${e.path} changed since the write`
    expected.set(e.path, e.preHash)
  }
  return null
}

// Summary of what a task changed, measured from its oldest pre-image to the current file. Read-only: it does not
// call recover(), so an in-flight write from another caller keeps its journal entry until its endWrite runs.
export function listChanges(dir: string, task: string): ChangeSummary {
  return summarize(task, entriesFor(dir, task))
}

// Undoes every journaled write of a task, newest first. Refusals come back as a typed result and
// nothing is restored when any entry would be refused.
export function undoTask(dir: string, task: string): UndoResult {
  recover(dir)
  const entries = entriesFor(dir, task)
  const summary = summarize(task, entries)
  const reason = precheck(entries)
  if (reason) return { status: 'refused', reason, summary }
  try {
    for (const e of entries) undo(dir, e.key)
  } catch (err) {
    if (err instanceof UndoRefused) return { status: 'refused', reason: err.message, summary }
    throw err
  }
  return { status: 'undone', summary }
}
