import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskError, openTaskStore } from './tasks'
import { META_FILE, openTaskMeta } from './tasks-meta'

const setup = () => {
  const app = mkdtempSync(join(tmpdir(), 'tasks-meta-'))
  return { app, cleanup: () => rmSync(app, { recursive: true, force: true }) }
}

test('flags default to off and survive a reopen', () => {
  const { app, cleanup } = setup()
  try {
    const tasks = openTaskStore(app)
    const t = tasks.create('Ship M1')
    const meta = openTaskMeta(app, tasks)
    expect(meta.corrupt).toBe(false)
    expect(meta.flags(t.id)).toEqual({ pinned: false, archived: false })
    meta.setPinned(t.id, true)
    meta.setArchived(t.id, true)
    const again = openTaskMeta(app, tasks)
    expect(again.flags(t.id)).toEqual({ pinned: true, archived: true })
    expect(again.all()).toEqual({ [t.id]: { pinned: true, archived: true } })
  } finally {
    cleanup()
  }
})

test('sidecar sits at appDataDir/tasks-meta.json and never touches tasks/', () => {
  const { app, cleanup } = setup()
  try {
    const tasks = openTaskStore(app)
    const t = tasks.create('Keep tasks clean')
    const before = readdirSync(join(app, 'tasks')).sort()
    const meta = openTaskMeta(app, tasks)
    meta.setPinned(t.id, true)
    expect(readdirSync(join(app, 'tasks')).sort()).toEqual(before)
    const taskJson = JSON.parse(readFileSync(join(app, 'tasks', `${t.id}.json`), 'utf8'))
    expect(Object.keys(taskJson).sort()).toEqual(['checklist', 'createdAt', 'goal', 'id', 'updatedAt'])
    const sidecar = JSON.parse(readFileSync(join(app, META_FILE), 'utf8'))
    expect(sidecar).toEqual({ version: 1, tasks: { [t.id]: { pinned: true, archived: false } } })
    expect(readdirSync(app).filter((n) => n.endsWith('.tmp'))).toEqual([])
  } finally {
    cleanup()
  }
})

test('unpinning and unarchiving to both-off removes the entry', () => {
  const { app, cleanup } = setup()
  try {
    const tasks = openTaskStore(app)
    const t = tasks.create('Toggle')
    const meta = openTaskMeta(app, tasks)
    expect(meta.setArchived(t.id, true)).toEqual({ pinned: false, archived: true })
    expect(meta.setPinned(t.id, true)).toEqual({ pinned: true, archived: true })
    meta.setPinned(t.id, false)
    meta.setArchived(t.id, false)
    expect(meta.all()).toEqual({})
  } finally {
    cleanup()
  }
})

test('flags for an unknown task throw not-found and store nothing', () => {
  const { app, cleanup } = setup()
  try {
    const tasks = openTaskStore(app)
    const meta = openTaskMeta(app, tasks)
    expect(() => meta.setPinned('0123456789abcdef', true)).toThrow(TaskError)
    expect(() => meta.setArchived('../etc', true)).toThrow(TaskError)
    expect(meta.all()).toEqual({})
  } finally {
    cleanup()
  }
})

test('corrupt sidecar resets to empty and reports a flag without throwing', () => {
  const { app, cleanup } = setup()
  try {
    const tasks = openTaskStore(app)
    const t = tasks.create('Corrupt me')
    const bad = [
      '{not json',
      JSON.stringify({ version: 2, tasks: {} }),
      JSON.stringify({ version: 1, tasks: { [t.id]: { pinned: 'yes', archived: false } } }),
      '{"version":1,"tasks":{"__proto__":{"pinned":true,"archived":false}}}',
      JSON.stringify({ version: 1, tasks: [] }),
    ]
    for (const text of bad) {
      writeFileSync(join(app, META_FILE), text)
      const meta = openTaskMeta(app, tasks)
      expect(meta.corrupt).toBe(true)
      expect(meta.all()).toEqual({})
      expect(meta.flags(t.id)).toEqual({ pinned: false, archived: false })
    }
    const meta = openTaskMeta(app, tasks)
    meta.setPinned(t.id, true)
    expect(openTaskMeta(app, tasks).corrupt).toBe(false)
  } finally {
    cleanup()
  }
})

test('rename goes through TaskStore.update and keeps flags separate', () => {
  const { app, cleanup } = setup()
  try {
    const tasks = openTaskStore(app)
    const t = tasks.create('Old goal')
    const meta = openTaskMeta(app, tasks)
    meta.setPinned(t.id, true)
    const renamed = meta.rename(t.id, '  New goal  ')
    expect(renamed.goal).toBe('New goal')
    expect(tasks.get(t.id).goal).toBe('New goal')
    expect(meta.flags(t.id).pinned).toBe(true)
    expect(() => meta.rename(t.id, '   ')).toThrow(TaskError)
    expect(tasks.get(t.id).goal).toBe('New goal')
  } finally {
    cleanup()
  }
})
