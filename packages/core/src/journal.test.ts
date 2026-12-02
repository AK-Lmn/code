import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  UndoRefused,
  appendDecision,
  beginWrite,
  canonical,
  endWrite,
  journaledWrite,
  payloadSha256,
  readDecisions,
  recover,
  undo,
  writeAtomic,
} from './journal'

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'journal-'))
  const app = join(root, 'app')
  const proj = join(root, 'proj')
  mkdirSync(proj)
  return { root, app, proj, file: (name: string) => join(proj, name) }
}

// Seeded PRNG so the 200-case run is reproducible.
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
const randBytes = (rnd: () => number, n: number) => Buffer.from(Array.from({ length: n }, () => Math.floor(rnd() * 256)))

test('undo restores a file byte-identical after a binary overwrite', () => {
  const { app, file } = setup()
  const path = file('a.bin')
  const original = Buffer.from([0, 255, 10, 13, 0xc3, 0x28])
  writeFileSync(path, original)
  journaledWrite(app, 'task:1', path, Buffer.from([1, 2, 3]))
  expect(readFileSync(path)).toEqual(Buffer.from([1, 2, 3]))
  undo(app, 'task:1')
  expect(readFileSync(path).equals(original)).toBe(true)
})

test('undo deletes a file the agent created', () => {
  const { app, file } = setup()
  const path = file('new.txt')
  journaledWrite(app, 'task:2', path, 'hello')
  expect(existsSync(path)).toBe(true)
  undo(app, 'task:2')
  expect(existsSync(path)).toBe(false)
})

test('the pre-image is journaled before the target changes', () => {
  const { app, file } = setup()
  const path = file('b.txt')
  writeFileSync(path, 'before')
  const entry = beginWrite(app, 'task:3', path)
  expect(entry.preHash).not.toBeNull()
  expect(Buffer.from(entry.preImage, 'base64').toString()).toBe('before')
  writeAtomic(path, 'after')
  endWrite(app, 'task:3')
  undo(app, 'task:3')
  expect(readFileSync(path, 'utf8')).toBe('before')
})

test('undo refuses when the file changed since the write and leaves it alone', () => {
  const { app, file } = setup()
  const path = file('c.txt')
  writeFileSync(path, 'v0')
  journaledWrite(app, 'task:4', path, 'v1')
  writeFileSync(path, 'user edit')
  expect(() => undo(app, 'task:4')).toThrow(UndoRefused)
  expect(readFileSync(path, 'utf8')).toBe('user edit')
})

test('a journal key cannot be reused, so a pre-image is never overwritten', () => {
  const { app, file } = setup()
  const path = file('d.txt')
  writeFileSync(path, 'x')
  beginWrite(app, 'task:5', path)
  expect(() => beginWrite(app, 'task:5', path)).toThrow(/already has an entry/)
})

test('kill before the rename: recover drops the entry and the target is unchanged', () => {
  const { app, file } = setup()
  const path = file('e.txt')
  writeFileSync(path, 'keep')
  beginWrite(app, 'task:6', path)
  writeFileSync(`${path}.dead.tmp`, 'half written') // simulated crash mid-write
  expect(recover(app)).toEqual(['task:6'])
  expect(readFileSync(path, 'utf8')).toBe('keep')
  expect(() => undo(app, 'task:6')).toThrow(/no journal entry/)
})

test('kill after the rename but before endWrite: recover settles it and undo still restores', () => {
  const { app, file } = setup()
  const path = file('f.txt')
  writeFileSync(path, 'old')
  beginWrite(app, 'task:7', path)
  writeAtomic(path, 'new')
  expect(recover(app)).toEqual(['task:7'])
  expect(() => undo(app, 'task:7')).not.toThrow()
  expect(readFileSync(path, 'utf8')).toBe('old')
})

test('undo refuses an entry whose write never completed', () => {
  const { app, file } = setup()
  const path = file('g.txt')
  writeFileSync(path, 'old')
  beginWrite(app, 'task:8', path)
  writeAtomic(path, 'new')
  expect(() => undo(app, 'task:8')).toThrow(UndoRefused)
})

test('recover leaves completed entries alone and is idempotent', () => {
  const { app, file } = setup()
  journaledWrite(app, 'task:9', file('h.txt'), 'x')
  expect(recover(app)).toEqual([])
  expect(recover(app)).toEqual([])
  undo(app, 'task:9')
})

test('200 random write and edit calls over four files undo byte-identical', () => {
  const { app, file } = setup()
  const rnd = rng(118)
  const paths = ['a', 'b', 'c', 'd'].map(file)
  const original = paths.map((p, i) => (i < 2 ? randBytes(rnd, 1 + Math.floor(rnd() * 300)) : null))
  original.forEach((bytes, i) => bytes && writeFileSync(paths[i], bytes))

  const keys: string[] = []
  for (let i = 0; i < 200; i++) {
    const idx = Math.floor(rnd() * paths.length)
    const path = paths[idx]
    const cur = readBytesOrEmpty(path)
    const key = `task:${i}`
    if (rnd() < 0.4 || cur.length === 0) {
      journaledWrite(app, key, path, randBytes(rnd, Math.floor(rnd() * 300))) // write_file: full replace
    } else {
      const at = Math.floor(rnd() * cur.length) // edit_file: replace a random span
      const len = Math.floor(rnd() * (cur.length - at))
      const next = Buffer.concat([cur.subarray(0, at), randBytes(rnd, Math.floor(rnd() * 40)), cur.subarray(at + len)])
      journaledWrite(app, key, path, next)
    }
    keys.push(key)
  }

  for (const key of keys.reverse()) undo(app, key)
  paths.forEach((p, i) => {
    if (original[i] === null) expect(existsSync(p)).toBe(false)
    else expect(readFileSync(p).equals(original[i] as Buffer)).toBe(true)
  })
  expect(readdirSync(join(app, 'journal'))).toEqual([])
})

function readBytesOrEmpty(path: string): Buffer {
  return existsSync(path) ? readFileSync(path) : Buffer.alloc(0)
}

test('writeAtomic leaves no tmp file behind on success', () => {
  const { proj } = setup()
  writeAtomic(join(proj, 'z.txt'), 'data')
  expect(readdirSync(proj)).toEqual(['z.txt'])
})

test('canonical hashing ignores key order and is stable', () => {
  expect(payloadSha256({ a: 1, b: [2, { y: 1, x: 2 }] })).toBe(payloadSha256({ b: [2, { x: 2, y: 1 }], a: 1 }))
  expect(canonical({ b: 1, a: 'x' })).toBe('{"a":"x","b":1}')
  expect(payloadSha256({ a: 1 })).not.toBe(payloadSha256({ a: 2 }))
})

test('decision log: one line per call, sequence numbers rise, earlier lines are never rewritten', () => {
  const { app } = setup()
  const first = appendDecision(app, 'approval.decided', { approvalId: 'ap1', decision: 'approved' })
  const before = readFileSync(join(app, 'decisions.jsonl'), 'utf8')
  const second = appendDecision(app, 'run_command', { argv: ['bun', 'test'], cwd: '/p' })
  const after = readFileSync(join(app, 'decisions.jsonl'), 'utf8')

  expect(first.seq).toBe(1)
  expect(second.seq).toBe(2)
  expect(after.startsWith(before)).toBe(true)
  const lines = readDecisions(app)
  expect(lines.map((l) => l.type)).toEqual(['approval.decided', 'run_command'])
  expect(lines[0].payloadSha256).toBe(payloadSha256({ approvalId: 'ap1', decision: 'approved' }))
})

test('decision log: many appends keep order and one line each', () => {
  const { app } = setup()
  for (let i = 0; i < 50; i++) appendDecision(app, 'mode.changed', { to: i % 2 ? 'ask' : 'plan' })
  const lines = readDecisions(app)
  expect(lines.length).toBe(50)
  expect(lines.map((l) => l.seq)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
})

test('decision log: a missing directory is created and an empty log reads as []', () => {
  const { root } = setup()
  const nested = join(root, 'deep', 'er')
  expect(readDecisions(nested)).toEqual([])
  appendDecision(nested, 'taint.cleared', { by: 'user' })
  expect(readDecisions(nested).length).toBe(1)
  rmSync(nested, { recursive: true, force: true })
})
