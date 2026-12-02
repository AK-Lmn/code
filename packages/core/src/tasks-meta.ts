// Pin and archive flags for tasks (plan v0.4 M1). Flags live in a sidecar at <appDataDir>/tasks-meta.json.
// The tasks/ directory belongs to tasks.ts and is never written here. Rename goes through TaskStore.update.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomic } from './journal'
import type { Task, TaskStore } from './tasks'

export type TaskFlags = { pinned: boolean; archived: boolean }
export type MetaSnapshot = Record<string, TaskFlags>

export const META_FILE = 'tasks-meta.json'
export const META_VERSION = 1

const ID_RE = /^[0-9a-f]{16}$/
const OFF: TaskFlags = Object.freeze({ pinned: false, archived: false })

export type TaskMetaStore = {
  // True when the sidecar was unreadable or malformed on open. State then starts empty; nothing threw.
  readonly corrupt: boolean
  flags(id: string): TaskFlags
  all(): MetaSnapshot
  setPinned(id: string, pinned: boolean): TaskFlags
  setArchived(id: string, archived: boolean): TaskFlags
  rename(id: string, goal: string): Task
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// Strict parse: any shape mismatch returns null so the caller resets to empty.
function parseSidecar(text: string): Map<string, TaskFlags> | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(v) || v.version !== META_VERSION || !isObj(v.tasks)) return null
  const out = new Map<string, TaskFlags>()
  for (const [id, f] of Object.entries(v.tasks)) {
    if (!ID_RE.test(id) || !isObj(f) || typeof f.pinned !== 'boolean' || typeof f.archived !== 'boolean') return null
    out.set(id, { pinned: f.pinned, archived: f.archived })
  }
  return out
}

function loadState(file: string): { state: Map<string, TaskFlags>; corrupt: boolean } {
  if (!existsSync(file)) return { state: new Map(), corrupt: false }
  try {
    const parsed = parseSidecar(readFileSync(file, 'utf8'))
    return parsed ? { state: parsed, corrupt: false } : { state: new Map(), corrupt: true }
  } catch {
    return { state: new Map(), corrupt: true }
  }
}

// Opens the sidecar under appDataDir. Tasks are checked through the given TaskStore, which owns the tasks/ dir.
export function openTaskMeta(appDataDir: string, tasks: TaskStore): TaskMetaStore {
  mkdirSync(appDataDir, { recursive: true, mode: 0o700 })
  const file = join(appDataDir, META_FILE)
  let { state, corrupt } = loadState(file)

  // Entries with both flags off are dropped so the sidecar only holds what differs from the default.
  const persist = (next: Map<string, TaskFlags>): void => {
    const body: Record<string, TaskFlags> = {}
    for (const [id, f] of next) body[id] = f
    writeAtomic(file, `${JSON.stringify({ version: META_VERSION, tasks: body }, null, 2)}\n`)
    state = next
    corrupt = false
  }

  const setFlags = (id: string, patch: Partial<TaskFlags>): TaskFlags => {
    tasks.get(id) // throws not-found for an unknown or malformed id
    const cur = state.get(id) ?? OFF
    const next = { ...cur, ...patch }
    const copy = new Map(state)
    if (next.pinned || next.archived) copy.set(id, next)
    else copy.delete(id)
    persist(copy)
    return next
  }

  return {
    get corrupt() {
      return corrupt
    },
    flags(id) {
      return state.get(id) ?? OFF
    },
    all() {
      return Object.fromEntries(state)
    },
    setPinned(id, pinned) {
      return setFlags(id, { pinned })
    },
    setArchived(id, archived) {
      return setFlags(id, { archived })
    },
    rename(id, goal) {
      return tasks.update(id, { goal })
    },
  }
}
