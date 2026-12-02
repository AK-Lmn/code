// Task JSON persistence in the app data dir (plan v0.4 M1, ADR-118). One file per task under <dir>/tasks.
// Ids are random hex, so they are safe as file names. Writes are atomic (tmp + rename).
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { isInside, realpathOfExisting } from './paths'
import { writeAtomic } from './journal'

export type ChecklistItem = { text: string; done: boolean }

export type Task = {
  id: string
  goal: string
  checklist: ChecklistItem[]
  createdAt: string // ISO 8601
  updatedAt: string // ISO 8601
}

export type TaskPatch = { goal?: string; checklist?: ChecklistItem[] }

export class TaskError extends Error {
  constructor(
    readonly code: 'not-found' | 'invalid' | 'corrupt',
    message: string,
  ) {
    super(message)
    this.name = 'TaskError'
  }
}

export const MAX_GOAL = 2000
export const MAX_ITEMS = 100
export const MAX_ITEM_TEXT = 500

const ID_RE = /^[0-9a-f]{16}$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/

const invalid = (msg: string): never => {
  throw new TaskError('invalid', msg)
}

function checkGoal(v: unknown): string {
  if (typeof v !== 'string') return invalid('goal must be a string')
  const goal = v.trim()
  if (goal === '') return invalid('goal must not be empty')
  if (goal.length > MAX_GOAL) return invalid(`goal is longer than ${MAX_GOAL} characters`)
  return goal
}

function checkChecklist(v: unknown): ChecklistItem[] {
  if (!Array.isArray(v)) return invalid('checklist must be an array')
  if (v.length > MAX_ITEMS) return invalid(`checklist has more than ${MAX_ITEMS} items`)
  return v.map((item, i) => {
    if (typeof item !== 'object' || item === null) return invalid(`checklist[${i}] must be an object`)
    const { text, done } = item as Record<string, unknown>
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_ITEM_TEXT) {
      return invalid(`checklist[${i}].text must be 1-${MAX_ITEM_TEXT} characters`)
    }
    if (typeof done !== 'boolean') return invalid(`checklist[${i}].done must be a boolean`)
    return { text, done }
  })
}

function checkTime(v: unknown, field: string): string {
  if (typeof v !== 'string' || !ISO_RE.test(v) || Number.isNaN(Date.parse(v))) {
    return invalid(`${field} must be an ISO 8601 UTC timestamp`)
  }
  return v
}

// Hand-written schema check for a task read from disk or a caller. Returns a clean copy.
export function validateTask(v: unknown): Task {
  if (typeof v !== 'object' || v === null) return invalid('task must be an object')
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'string' || !ID_RE.test(o.id)) return invalid('task id is not a valid id')
  return {
    id: o.id,
    goal: checkGoal(o.goal),
    checklist: checkChecklist(o.checklist),
    createdAt: checkTime(o.createdAt, 'createdAt'),
    updatedAt: checkTime(o.updatedAt, 'updatedAt'),
  }
}

export type TaskStore = {
  create(goal: string): Task
  list(): Task[]
  get(id: string): Task
  update(id: string, patch: TaskPatch): Task
}

// Opens (or creates) the task store under appDataDir/tasks. Reopening the same dir restores every task.
export function openTaskStore(appDataDir: string): TaskStore {
  const dir = join(appDataDir, 'tasks')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const realDir = realpathOfExisting(dir)

  // Id is checked against a strict pattern first; the containment check is defense in depth.
  const fileFor = (id: string): string => {
    if (!ID_RE.test(id)) throw new TaskError('not-found', 'no such task')
    const file = join(realDir, `${id}.json`)
    if (!isInside(realDir, realpathOfExisting(file))) throw new TaskError('invalid', 'task path escapes the data dir')
    return file
  }

  const read = (id: string): Task => {
    const file = fileFor(id)
    if (!existsSync(file)) throw new TaskError('not-found', 'no such task')
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      throw new TaskError('corrupt', `task ${id} is not valid JSON`)
    }
    try {
      const task = validateTask(parsed)
      if (task.id !== id) throw new TaskError('corrupt', `task file ${id} holds another id`)
      return task
    } catch (e) {
      if (e instanceof TaskError && e.code === 'invalid') throw new TaskError('corrupt', `task ${id}: ${e.message}`)
      throw e
    }
  }

  const save = (task: Task): void => writeAtomic(fileFor(task.id), JSON.stringify(task, null, 2))

  return {
    create(goal) {
      const now = new Date().toISOString()
      const task: Task = {
        id: randomBytes(8).toString('hex'),
        goal: checkGoal(goal),
        checklist: [],
        createdAt: now,
        updatedAt: now,
      }
      save(task)
      return task
    },

    // Corrupt or foreign files are skipped, so one bad file never hides the rest. get() reports them.
    list() {
      const tasks: Task[] = []
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.json')) continue
        try {
          tasks.push(read(name.slice(0, -'.json'.length)))
        } catch (e) {
          if (!(e instanceof TaskError)) throw e
        }
      }
      return tasks.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    },

    get(id) {
      return read(id)
    },

    update(id, patch) {
      const task = read(id)
      const next: Task = {
        ...task,
        goal: patch.goal === undefined ? task.goal : checkGoal(patch.goal),
        checklist: patch.checklist === undefined ? task.checklist : checkChecklist(patch.checklist),
        updatedAt: new Date().toISOString(),
      }
      save(next)
      return next
    },
  }
}
