import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunResult } from '../command'
import { capText, runCommandTool } from './run-command'

// Trivial local scripts only. Inline flags (-e, -c) are denied by command.ts, so the scripts live in a temp dir.
const root = mkdtempSync(join(tmpdir(), 'run-command-test-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const script = (name: string, body: string) => {
  const p = join(root, name)
  writeFileSync(p, body)
  return p
}
const node = process.execPath

test('returns exit code and stdout from a real local argv', async () => {
  const s = script('ok.js', "process.stdout.write('hi'); process.exit(3)")
  const r = await runCommandTool({ argv: [node, s] }, { root })
  expect(r).toMatchObject({ ok: true, code: 3, stdout: 'hi', stderr: '', truncated: false, timedOut: false })
})

test('caps output and reports truncation', async () => {
  const s = script('big.js', "process.stdout.write('x'.repeat(5000))")
  const r = await runCommandTool({ argv: [node, s] }, { root, maxOutputBytes: 100 })
  expect(r.ok).toBe(true)
  if (!r.ok) return
  expect(Buffer.byteLength(r.stdout)).toBe(100)
  expect(r.truncated).toBe(true)
})

test('kills a command that outlives the timeout', async () => {
  const s = script('sleep.js', 'setTimeout(() => {}, 30000)')
  const started = Date.now()
  const r = await runCommandTool({ argv: [node, s] }, { root, timeoutMs: 200 })
  expect(r.ok).toBe(true)
  if (!r.ok) return
  expect(r.timedOut).toBe(true)
  expect(r.cancelled).toBe(true)
  expect(r.stderr).toContain('time limit')
  expect(Date.now() - started).toBeLessThan(10_000)
})

test('caller abort cancels without marking a timeout', async () => {
  const s = script('sleep2.js', 'setTimeout(() => {}, 30000)')
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 100)
  const r = await runCommandTool({ argv: [node, s] }, { root, signal: ac.signal, timeoutMs: 20_000 })
  expect(r.ok).toBe(true)
  if (!r.ok) return
  expect(r.cancelled).toBe(true)
  expect(r.timedOut).toBe(false)
})

test('refuses shells, inline interpreter flags and foreign cwd before spawning', async () => {
  let calls = 0
  const run = async (): Promise<RunResult> => {
    calls++
    return { code: 0, signal: null, stdout: '', stderr: '', cancelled: false }
  }
  const opts = { root, run }
  expect((await runCommandTool({ argv: ['sh', '-c', 'echo x'] }, opts)).ok).toBe(false)
  expect((await runCommandTool({ argv: ['bun', '-e', '1'] }, opts)).ok).toBe(false)
  expect((await runCommandTool({ argv: ['node', '--eval=1'] }, opts)).ok).toBe(false)
  expect((await runCommandTool({ argv: ['env', 'ls'] }, opts)).ok).toBe(false)
  expect((await runCommandTool({ argv: ['ls'], cwd: '/' }, opts)).ok).toBe(false)
  expect((await runCommandTool({ argv: [] }, opts)).ok).toBe(false)
  expect(calls).toBe(0)
})

test('passes argv, root and output through an injected runner', async () => {
  const seen: { argv: string[]; root: string }[] = []
  const run = async (argv: string[], o: { root: string }): Promise<RunResult> => {
    seen.push({ argv, root: o.root })
    return { code: 0, signal: null, stdout: 'abcdef', stderr: 'err', cancelled: false }
  }
  const r = await runCommandTool({ argv: ['git', 'status'] }, { root, run, maxOutputBytes: 4 })
  expect(seen).toEqual([{ argv: ['git', 'status'], root }])
  expect(r).toMatchObject({ ok: true, code: 0, stdout: 'abcd', stderr: 'err', truncated: true })
})

test('capText keeps whole characters at the cut', () => {
  expect(capText('héllo', 2)).toEqual({ text: 'h', truncated: true })
  expect(capText('abc', 10)).toEqual({ text: 'abc', truncated: false })
})

test('a script in a loaded skill folder can be named; outside folders still cannot (ADR-140)', async () => {
  const skill = mkdtempSync(join(tmpdir(), 'run-command-skill-'))
  const scriptPath = join(skill, 'classify.sh')
  writeFileSync(scriptPath, '#!/bin/sh\n')
  const run = async (): Promise<RunResult> => ({ code: 0, signal: null, stdout: '', stderr: '', cancelled: false })
  expect(await runCommandTool({ argv: ['cat', scriptPath] }, { root, run })).toMatchObject({ ok: false })
  expect(await runCommandTool({ argv: ['cat', scriptPath] }, { root, run, readRoots: [skill] })).toMatchObject({ ok: true })
  const sibling = join(skill, '..', 'not-the-skill.txt')
  writeFileSync(sibling, 'x')
  expect(await runCommandTool({ argv: ['cat', sibling] }, { root, run, readRoots: [skill] })).toMatchObject({ ok: false })
  rmSync(skill, { recursive: true, force: true })
})
