import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beginWrite, endWrite, journaledWrite } from './journal'
import { lineDiff, listChanges, pruneJournal, undoTask } from './undo'

const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

const setup = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'undo-')))
  roots.push(root)
  const app = join(root, 'app')
  const proj = join(root, 'proj')
  mkdirSync(app)
  mkdirSync(proj)
  return { app, file: (name: string) => join(proj, name) }
}

test('lineDiff counts added and removed lines', () => {
  expect(lineDiff('', 'a\nb\n')).toEqual({ added: 2, removed: 0 })
  expect(lineDiff('a\nb\n', '')).toEqual({ added: 0, removed: 2 })
  expect(lineDiff('one\ntwo\nthree\n', 'one\n2\nthree\nfour\n')).toEqual({ added: 2, removed: 1 })
  expect(lineDiff('same\n', 'same\n')).toEqual({ added: 0, removed: 0 })
  expect(lineDiff('x', 'x\n')).toEqual({ added: 0, removed: 0 })
})

test('add: a new file counts every line as added', () => {
  const { app, file } = setup()
  journaledWrite(app, 'task-add:1', file('new.txt'), 'alpha\nbeta\ngamma\n')
  const s = listChanges(app, 'task-add')
  expect(s.files).toEqual([{ path: file('new.txt'), added: 3, removed: 0 }])
  expect(s.added).toBe(3)
  expect(s.removed).toBe(0)
})

test('edit: changed lines count as removed and added', () => {
  const { app, file } = setup()
  const path = file('edit.txt')
  writeFileSync(path, 'one\ntwo\nthree\n')
  journaledWrite(app, 'task-edit:1', path, 'one\n2\nthree\nfour\n')
  const s = listChanges(app, 'task-edit')
  expect(s.files).toEqual([{ path, added: 2, removed: 1 }])
  expect(s.added).toBe(2)
  expect(s.removed).toBe(1)
})

test('delete: emptied content counts every old line as removed', () => {
  const { app, file } = setup()
  const path = file('gone.txt')
  writeFileSync(path, 'x\ny\n')
  journaledWrite(app, 'task-del:1', path, '')
  const s = listChanges(app, 'task-del')
  expect(s.files).toEqual([{ path, added: 0, removed: 2 }])
  expect(s.removed).toBe(2)
})

test('delete: a removed file counts its lines as removed in the summary', () => {
  const { app, file } = setup()
  const path = file('rm.txt')
  writeFileSync(path, 'x\ny\nz\n')
  beginWrite(app, 'task-rm:1', path)
  rmSync(path)
  endWrite(app, 'task-rm:1')
  const s = listChanges(app, 'task-rm')
  expect(s.files).toEqual([{ path, added: 0, removed: 3 }])
  expect(existsSync(path)).toBe(false)
})

test('totals sum across files and unchanged files are left out', () => {
  const { app, file } = setup()
  const a = file('a.txt')
  const b = file('b.txt')
  writeFileSync(a, 'keep\n')
  writeFileSync(b, 'old\n')
  journaledWrite(app, 'task-tot:1', a, 'keep\nmore\n')
  journaledWrite(app, 'task-tot:2', b, 'new\n')
  const s = listChanges(app, 'task-tot')
  expect(s.files.length).toBe(2)
  expect(s.added).toBe(2)
  expect(s.removed).toBe(1)
})

test('undoTask restores files and returns the summary', () => {
  const { app, file } = setup()
  const path = file('undo.txt')
  writeFileSync(path, 'before\n')
  journaledWrite(app, 'task-ok:1', path, 'after\nextra\n')
  const r = undoTask(app, 'task-ok')
  expect(r.status).toBe('undone')
  if (r.status !== 'undone') return
  expect(r.summary.files).toEqual([{ path, added: 2, removed: 1 }])
  expect(readFileSync(path, 'utf8')).toBe('before\n')
})

test('undoTask skips a hand-edited file, restores the others and says why', () => {
  const { app, file } = setup()
  const changed = file('changed.txt')
  const other = file('other.txt')
  writeFileSync(changed, 'base\n')
  writeFileSync(other, 'base\n')
  journaledWrite(app, 'task-ref:1', changed, 'written\n')
  journaledWrite(app, 'task-ref:2', other, 'written\n')
  writeFileSync(changed, 'edited by user\n')
  const r = undoTask(app, 'task-ref')
  expect(r.status).toBe('partial')
  if (r.status !== 'partial') return
  expect(r.skipped).toEqual([{ path: changed, reason: `${changed} changed since the write` }])
  expect(r.summary.files.length).toBe(2)
  expect(readFileSync(changed, 'utf8')).toBe('edited by user\n')
  expect(readFileSync(other, 'utf8')).toBe('base\n')
})

test('undoTask refuses when every file was edited, with the skipped list', () => {
  const { app, file } = setup()
  const path = file('only.txt')
  writeFileSync(path, 'base\n')
  journaledWrite(app, 'task-all:1', path, 'written\n')
  writeFileSync(path, 'mine\n')
  const r = undoTask(app, 'task-all')
  expect(r.status).toBe('refused')
  if (r.status !== 'refused') return
  expect(r.reason).toContain('changed since the write')
  expect(r.skipped?.map((k) => k.path)).toEqual([path])
})

test('pruneJournal drops old entries; listChanges reflects a changed entry after caching', () => {
  const { app, file } = setup()
  const path = file('old.txt')
  writeFileSync(path, 'a\n')
  journaledWrite(app, 'task-old:1', path, 'b\n')
  expect(listChanges(app, 'task-old').files.length).toBe(1)
  expect(pruneJournal(app, 1000, Date.now() + 5000)).toBe(1)
  expect(listChanges(app, 'task-old').files).toEqual([])
})

test('undoTask drops a write that never landed (recover settles it) and keeps the file', () => {
  const { app, file } = setup()
  const path = file('pending.txt')
  writeFileSync(path, 'orig\n')
  beginWrite(app, 'task-pend:1', path)
  const r = undoTask(app, 'task-pend')
  expect(r).toEqual({ status: 'undone', summary: { task: 'task-pend', files: [], added: 0, removed: 0 } })
  expect(readFileSync(path, 'utf8')).toBe('orig\n')
})

test('undoTask restores a write that landed but was never closed with endWrite', () => {
  const { app, file } = setup()
  const path = file('landed.txt')
  writeFileSync(path, 'orig\n')
  beginWrite(app, 'task-land:1', path, 'new\n')
  writeFileSync(path, 'new\n')
  const r = undoTask(app, 'task-land')
  expect(r.status).toBe('undone')
  if (r.status !== 'undone') return
  expect(r.summary.files).toEqual([{ path, added: 1, removed: 1 }])
  expect(readFileSync(path, 'utf8')).toBe('orig\n')
})

test('undoTask for an unknown task is a no-op with an empty summary', () => {
  const { app } = setup()
  expect(undoTask(app, 'nothing-here')).toEqual({
    status: 'undone',
    summary: { task: 'nothing-here', files: [], added: 0, removed: 0 },
  })
})

test('undoTask restores the original bytes when journal mtimes disagree with write order', () => {
  const { app, file } = setup()
  const path = file('order.txt')
  writeFileSync(path, 'A\n')
  journaledWrite(app, 'task-ord:1', path, 'B\n')
  journaledWrite(app, 'task-ord:2', path, 'C\n')
  const jdir = join(app, 'journal')
  const entryFiles = readdirSync(jdir).filter((n) => n.endsWith('.json'))
  const byKey = new Map(entryFiles.map((n) => [(JSON.parse(readFileSync(join(jdir, n), 'utf8')) as { key: string }).key, join(jdir, n)]))
  // Make the later write's journal file look older than the earlier one.
  utimesSync(byKey.get('task-ord:2') as string, new Date(1_000_000), new Date(1_000_000))
  utimesSync(byKey.get('task-ord:1') as string, new Date(2_000_000), new Date(2_000_000))
  const r = undoTask(app, 'task-ord')
  expect(r.status).toBe('undone')
  expect(readFileSync(path, 'utf8')).toBe('A\n')
})

test('undoTask restores the original bytes when two same-path entries share an mtime', () => {
  const { app, file } = setup()
  const path = file('tie.txt')
  writeFileSync(path, 'A\n')
  journaledWrite(app, 'task-tie:1', path, 'B\n')
  journaledWrite(app, 'task-tie:2', path, 'C\n')
  const jdir = join(app, 'journal')
  for (const n of readdirSync(jdir).filter((f) => f.endsWith('.json'))) {
    utimesSync(join(jdir, n), new Date(3_000_000), new Date(3_000_000))
  }
  const r = undoTask(app, 'task-tie')
  expect(r.status).toBe('undone')
  expect(readFileSync(path, 'utf8')).toBe('A\n')
})

test("listChanges during another writer's in-flight write keeps its journal entry", () => {
  const { app, file } = setup()
  const path = file('inflight.txt')
  writeFileSync(path, 'orig\n')
  beginWrite(app, 'task-x:1', path, 'new\n')
  // A listing runs while the write has not touched the file yet.
  listChanges(app, 'task-x')
  writeFileSync(path, 'new\n')
  expect(() => endWrite(app, 'task-x:1')).not.toThrow()
  const r = undoTask(app, 'task-x')
  expect(r.status).toBe('undone')
  expect(readFileSync(path, 'utf8')).toBe('orig\n')
})
