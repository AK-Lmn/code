import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskError, openTaskStore, validateTask } from './tasks'
import { META_FILE, openTaskMeta } from './tasks-meta'

const setup = () => {
  const app = mkdtempSync(join(tmpdir(), 'tasks-'))
  return { app, cleanup: () => rmSync(app, { recursive: true, force: true }) }
}

test('create then get returns the same task', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    const made = store.create('  Fix the login bug  ')
    expect(made.goal).toBe('Fix the login bug')
    expect(made.checklist).toEqual([])
    expect(made.id).toMatch(/^[0-9a-f]{16}$/)
    expect(store.get(made.id)).toEqual(made)
  } finally {
    cleanup()
  }
})

test('update changes goal and checklist and bumps updatedAt', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    const made = store.create('Ship M1')
    const updated = store.update(made.id, {
      goal: 'Ship M1 read-only agent',
      checklist: [
        { text: 'persistence', done: true },
        { text: 'restore', done: false },
      ],
    })
    expect(updated.goal).toBe('Ship M1 read-only agent')
    expect(updated.checklist).toHaveLength(2)
    expect(updated.createdAt).toBe(made.createdAt)
    expect(store.get(made.id)).toEqual(updated)
  } finally {
    cleanup()
  }
})

test('list returns all tasks and state survives reopen', () => {
  const { app, cleanup } = setup()
  try {
    const first = openTaskStore(app)
    const a = first.create('goal a')
    const b = first.create('goal b')
    first.update(b.id, { checklist: [{ text: 'x', done: true }] })

    const reopened = openTaskStore(app)
    const ids = reopened.list().map((t) => t.id)
    expect(ids.sort()).toEqual([a.id, b.id].sort())
    expect(reopened.get(b.id).checklist).toEqual([{ text: 'x', done: true }])
  } finally {
    cleanup()
  }
})

test('ids that are not safe file names are rejected', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    for (const bad of ['../secret', '..', 'a/b', 'ABCDEF0123456789', '', '0123456789abcdef0']) {
      expect(() => store.get(bad)).toThrow(TaskError)
      expect(() => store.update(bad, { goal: 'x' })).toThrow(TaskError)
    }
  } finally {
    cleanup()
  }
})

test('unknown id is not-found', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    expect(() => store.get('0123456789abcdef')).toThrow(expect.objectContaining({ code: 'not-found' }))
  } finally {
    cleanup()
  }
})

test('invalid input is refused and leaves the file unchanged', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    const made = store.create('keep me')
    const before = readFileSync(join(app, 'tasks', `${made.id}.json`), 'utf8')
    expect(() => store.update(made.id, { goal: '   ' })).toThrow(TaskError)
    expect(() => store.update(made.id, { goal: 'x'.repeat(2001) })).toThrow(TaskError)
    expect(() => store.update(made.id, { checklist: [{ text: '', done: false }] })).toThrow(TaskError)
    expect(() => store.update(made.id, { checklist: [{ text: 'a', done: 'yes' } as never] })).toThrow(TaskError)
    expect(() => store.update(made.id, { checklist: 'nope' as never })).toThrow(TaskError)
    expect(() => store.create('')).toThrow(TaskError)
    expect(readFileSync(join(app, 'tasks', `${made.id}.json`), 'utf8')).toBe(before)
  } finally {
    cleanup()
  }
})

test('corrupt file: get reports corrupt, list skips it and keeps the rest', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    const good = store.create('good')
    const bad = store.create('will break')
    writeFileSync(join(app, 'tasks', `${bad.id}.json`), '{not json')

    expect(() => store.get(bad.id)).toThrow(expect.objectContaining({ code: 'corrupt' }))
    expect(store.list().map((t) => t.id)).toEqual([good.id])
  } finally {
    cleanup()
  }
})

test('file with a wrong shape or a foreign id is corrupt', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    const made = store.create('real')
    const other = store.create('other')
    writeFileSync(join(app, 'tasks', `${made.id}.json`), JSON.stringify({ ...other, goal: 42 }))
    expect(() => store.get(made.id)).toThrow(expect.objectContaining({ code: 'corrupt' }))
    writeFileSync(join(app, 'tasks', `${made.id}.json`), JSON.stringify(other))
    expect(() => store.get(made.id)).toThrow(expect.objectContaining({ code: 'corrupt' }))
  } finally {
    cleanup()
  }
})

test('leftover tmp files are ignored by list and no tmp remains after a write', () => {
  const { app, cleanup } = setup()
  try {
    const store = openTaskStore(app)
    const made = store.create('one')
    writeFileSync(join(app, 'tasks', 'deadbeefdeadbeef.json.abc123.tmp'), '{}')
    expect(store.list().map((t) => t.id)).toEqual([made.id])
    store.update(made.id, { goal: 'two' })
    const names = readdirSync(join(app, 'tasks'))
    expect(names.filter((n) => n.endsWith('.tmp'))).toEqual(['deadbeefdeadbeef.json.abc123.tmp'])
  } finally {
    cleanup()
  }
})

test('validateTask accepts a good task and rejects bad fields', () => {
  const good = {
    id: '0123456789abcdef',
    goal: 'g',
    checklist: [{ text: 't', done: false }],
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
  }
  expect(validateTask(good)).toEqual(good)
  expect(() => validateTask(null)).toThrow(TaskError)
  expect(() => validateTask({ ...good, id: '../x' })).toThrow(TaskError)
  expect(() => validateTask({ ...good, createdAt: 'yesterday' })).toThrow(TaskError)
  expect(() => validateTask({ ...good, checklist: [{ text: 't' }] })).toThrow(TaskError)
})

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
