import { expect, test } from 'bun:test'
import { REGISTRY, resolve } from './catalog'
import { schemasFor } from './schema'
import { TOOLS } from '../modes'

const names = (s: { name: string }[]) => s.map((t) => t.name)
const W_NAMES = ['write_file', 'edit_file', 'run_command', 'git_write', 'web_fetch']
const R_NAMES = ['read_file', 'list_dir', 'search', 'git_read']

test('registry classes match ADR-103: R tools are read, the rest are write or shell', () => {
  for (const n of R_NAMES) expect(resolve(n)?.cls).toBe('read')
  for (const n of W_NAMES) expect(resolve(n)?.cls).not.toBe('read')
  expect(resolve('run_command')?.cls).toBe('shell')
  expect(REGISTRY.size).toBe(9)
})

test('unknown tool names resolve to null (default-deny)', () => {
  expect(resolve('delete_everything')).toBeNull()
  expect(resolve('')).toBeNull()
  expect(resolve('__proto__')).toBeNull()
  expect(resolve('toString')).toBeNull()
})

test('plan schema lists only R tools and no W name is serialized', () => {
  const plan = schemasFor('plan')
  expect(names(plan)).toEqual(R_NAMES)
  const body = JSON.stringify({ tools: plan })
  for (const w of W_NAMES) expect(body).not.toContain(w)
})

test('ask schema lists every registered tool', () => {
  expect(names(schemasFor('ask'))).toEqual([...REGISTRY.keys()])
})

test('schemas carry only name, description and parameters', () => {
  for (const s of schemasFor('ask')) expect(Object.keys(s).sort()).toEqual(['description', 'name', 'parameters'])
})

test('a custom registry with a write tool keeps it out of plan schemas', () => {
  const custom = new Map([
    ['read_x', { name: 'read_x', cls: 'read' as const, description: 'r', parameters: {} }],
    ['write_x', { name: 'write_x', cls: 'write' as const, description: 'w', parameters: {} }],
  ])
  expect(names(schemasFor('plan', custom))).toEqual(['read_x'])
})

test('modes TOOLS and catalog REGISTRY agree on tool names', () => {
  expect([...REGISTRY.keys()]).toEqual(TOOLS.map((t) => t.name))
})

test('every modes TOOLS entry resolves in REGISTRY with the same class', () => {
  for (const t of TOOLS) expect(resolve(t.name)?.cls).toBe(t.cls)
})
