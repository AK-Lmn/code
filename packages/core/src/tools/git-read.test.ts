import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitReadResult, ReadCall } from '../git'
import { gitReadTool } from './git-read'

// Fixture repos are plain directories with a .git/config file. No git process is started:
// refusals happen before spawn, and the pass-through test uses an injected runner.
const base = mkdtempSync(join(tmpdir(), 'git-read-test-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))
const repo = (name: string, config?: string, attrs?: string) => {
  const dir = join(base, name)
  mkdirSync(join(dir, '.git'), { recursive: true })
  if (config !== undefined) writeFileSync(join(dir, '.git', 'config'), config)
  if (attrs !== undefined) writeFileSync(join(dir, '.gitattributes'), attrs)
  return dir
}

test('returns the runner result unchanged in shape', async () => {
  const canned: GitReadResult = { ok: true, stdout: 'M a.ts\n', sensitive: ['.git/config'] }
  const seen: unknown[] = []
  const run = async (r: string, c: ReadCall, t?: number) => {
    seen.push([r, c, t])
    return canned
  }
  const dir = repo('clean')
  const call: ReadCall = { sub: 'status', flags: ['--short'] }
  const out = await gitReadTool(call, { repo: dir, run, timeoutMs: 5000 })
  expect(out).toBe(canned)
  expect(seen).toEqual([[dir, call, 5000]])
})

test('refuses a relative repo root without calling the runner', async () => {
  let called = false
  const out = await gitReadTool({ sub: 'status' }, {
    repo: 'relative/path',
    run: async () => {
      called = true
      return { ok: true, stdout: '', sensitive: [] }
    },
  })
  expect(out.ok).toBe(false)
  expect(called).toBe(false)
})

test('refuses repo config that sets fsmonitor, and still lists sensitive paths', async () => {
  const dir = repo('evil', '[core]\n\tfsmonitor = touch /tmp/x\n', '* diff=custom\n')
  const out = await gitReadTool({ sub: 'status' }, { repo: dir })
  expect(out.ok).toBe(false)
  if (out.ok) return
  expect(out.reason).toContain('core.fsmonitor')
  expect(out.sensitive).toEqual(expect.arrayContaining(['.git/config', '.gitattributes']))
})

test('refuses model-supplied config flags and output options before spawning git', async () => {
  const dir = repo('flags')
  const bad: ReadCall[] = [
    { sub: 'status', flags: ['-c', 'core.pager=x'] },
    { sub: 'diff', flags: ['--output=x'] },
    { sub: 'log', flags: ['--no-such-flag'] },
    { sub: 'push' },
  ]
  for (const call of bad) {
    const out = await gitReadTool(call, { repo: dir })
    expect(out.ok).toBe(false)
  }
})

test('refuses show of a secret path revision', async () => {
  const dir = repo('secret')
  const out = await gitReadTool({ sub: 'show', revs: ['HEAD:.env'] }, { repo: dir })
  expect(out).toMatchObject({ ok: false, reason: 'refused: secret path' })
})
