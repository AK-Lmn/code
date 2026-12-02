import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_ENTRIES, listDirTool } from './list-dir'

let base: string
let root: string

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'list-dir-test-')))
  root = join(base, 'project')
  mkdirSync(join(root, 'zeta'), { recursive: true })
  mkdirSync(join(root, 'alpha'), { recursive: true })
  mkdirSync(join(root, '.ssh'), { recursive: true })
  mkdirSync(join(root, 'app-data'), { recursive: true })
  writeFileSync(join(root, 'b.txt'), 'b')
  writeFileSync(join(root, 'a.txt'), 'a')
  writeFileSync(join(root, '.env'), 'TOKEN=1\n')
  writeFileSync(join(root, 'app-data', 'paste.key'), 'k\n')
  symlinkSync(join(base, 'elsewhere'), join(root, 'link'))
})

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

test('lists the root with sorted names and types', () => {
  const r = listDirTool(root, '.', { appDataDir: join(root, 'app-data') })
  expect(r).toEqual({
    ok: true,
    path: '.',
    truncated: false,
    entries: [
      { name: 'a.txt', type: 'file' },
      { name: 'alpha', type: 'dir' },
      { name: 'b.txt', type: 'file' },
      { name: 'link', type: 'symlink' },
      { name: 'zeta', type: 'dir' },
    ],
  })
})

test('omits secret entries and the app data dir from the listing', () => {
  const r = listDirTool(root, '.', { appDataDir: join(root, 'app-data') })
  expect(r.ok).toBe(true)
  if (r.ok) {
    const names = r.entries.map((e) => e.name)
    expect(names).not.toContain('.env')
    expect(names).not.toContain('.ssh')
    expect(names).not.toContain('app-data')
  }
})

test('lists a subdirectory with a relative path', () => {
  const r = listDirTool(root, 'alpha')
  expect(r).toEqual({ ok: true, path: 'alpha', entries: [], truncated: false })
})

test('caps the listing at 500 entries and reports truncated', () => {
  const big = join(root, 'many')
  mkdirSync(big)
  for (let i = 0; i < MAX_ENTRIES + 10; i++) writeFileSync(join(big, `f${String(i).padStart(4, '0')}`), '')
  const r = listDirTool(root, 'many')
  expect(r.ok).toBe(true)
  if (r.ok) {
    expect(r.entries.length).toBe(MAX_ENTRIES)
    expect(r.truncated).toBe(true)
    expect(r.entries[0].name).toBe('f0000')
    expect(r.entries[MAX_ENTRIES - 1].name).toBe(`f${String(MAX_ENTRIES - 1).padStart(4, '0')}`)
  }
})

test('exactly 500 entries is not truncated', () => {
  const exact = join(root, 'exact')
  mkdirSync(exact)
  for (let i = 0; i < MAX_ENTRIES; i++) writeFileSync(join(exact, `g${i}`), '')
  const r = listDirTool(root, 'exact')
  expect(r.ok && r.truncated).toBe(false)
  if (r.ok) expect(r.entries.length).toBe(MAX_ENTRIES)
})

test('refuses escapes, secret dirs and the app data dir', () => {
  expect(listDirTool(root, '..')).toMatchObject({ ok: false, code: 'escape' })
  expect(listDirTool(root, '.ssh')).toMatchObject({ ok: false, code: 'secret' })
  expect(listDirTool(root, 'app-data', { appDataDir: join(root, 'app-data') })).toMatchObject({
    ok: false,
    code: 'app-data',
  })
})

test('missing path is not-found and a file is not-dir', () => {
  expect(listDirTool(root, 'missing')).toMatchObject({ ok: false, code: 'not-found' })
  expect(listDirTool(root, 'a.txt')).toMatchObject({ ok: false, code: 'not-dir' })
})
