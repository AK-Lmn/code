import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CommandDenied, runCommand, validateCommand } from './command'

const ROOT = '/projects/demo'

// 60-case corpus (ADR-114): 30 allowed argv, 30 denied argv. Denied entries must never spawn.
const ALLOWED: string[][] = [
  ['ls'], ['ls', '-la'], ['git', 'status'], ['git', 'diff', '--stat'], ['git', 'log', '-p', '-n', '3'],
  ['bun', 'test'], ['bun', 'test', 'packages/core/src/command.test.ts'], ['bun', 'test', '--timeout', '5000'],
  ['npm', 'test'], ['npm', 'run', 'build'], ['npx', 'tsc', '--noEmit'], ['node', 'scripts/check.js'],
  ['node', '--version'], ['node', '-v'], ['python3', '-m', 'pytest', '-q'], ['python3', '-m', 'unittest'],
  ['cargo', 'test'], ['go', 'test', './...'], ['make', 'test'], ['/bin/ls'],
  ['cat', 'README.md'], ['grep', '-rn', 'TODO', 'src'], ['echo', 'hello; rm -rf /'], ['rg', '--files'],
  ['ruby', 'script.rb'], ['perl', '-w', 'x.pl'], ['python', 'script.py', '--count', '3'], ['gh', 'pr', 'view', '12'],
  ['wc', '-l', 'a.txt'], ['pwd'],
]
const DENIED: string[][] = [
  ['sh', '-c', 'ls'], ['bash', '-c', 'rm -rf x'], ['/bin/sh', '-c', 'id'], ['zsh'], ['dash', '-s'],
  ['eval', 'ls'], ['exec', 'ls'], ['env', 'sh', '-c', 'id'], ['xargs', 'rm'], ['sudo', 'ls'],
  ['busybox', 'sh'], ['node', '-e', '1'], ['node', '-p', '1'], ['node', '--eval', '1'], ['node', '-pe', '1'],
  ['node', '-r', 'x.js'], ['python', '-c', 'print(1)'], ['python3', '-Sc', 'x'], ['python3', '-E', '-c', 'x'],
  ['perl', '-e', '1'], ['perl', '-E', 'say 1'], ['ruby', '-e', '1'], ['bun', '-e', '1'],
  ['bun', '--eval=1'], ['deno', 'eval', '1'], ['lua', '-e', '1'], ['php', '-r', 'x'],
  ['nohup', 'x'], ['timeout', '5', 'ls'], ['ls\u0000x'],
]

test('corpus has 30 allowed and 30 denied argv', () => {
  expect(ALLOWED.length).toBe(30)
  expect(DENIED.length).toBe(30)
})
for (const argv of ALLOWED) {
  test(`allows ${JSON.stringify(argv)}`, () => {
    expect(validateCommand(argv, ROOT)).toEqual({ ok: true })
  })
}
for (const argv of DENIED) {
  test(`denies ${JSON.stringify(argv)}`, () => {
    expect(validateCommand(argv, ROOT).ok).toBe(false)
  })
}

test('rejects non-array, empty, non-string and empty-program argv', () => {
  expect(validateCommand('ls -la', ROOT).ok).toBe(false)
  expect(validateCommand([], ROOT).ok).toBe(false)
  expect(validateCommand(['ls', 3], ROOT).ok).toBe(false)
  expect(validateCommand(['ls', null], ROOT).ok).toBe(false)
  expect(validateCommand([''], ROOT).ok).toBe(false)
})
test('denies inline code on versioned interpreter names and attached flags (ADR-114 s.2)', () => {
  const bypass: string[][] = [
    ['python3.12', '-c', 'print(1)'], ['python3', '-cprint(1)'], ['node22', '-e', '1'],
    ['node', '--require', 'x.js'], ['node', '--import=x.mjs'], ['python3.12', '-Sc', 'x'],
    ['bun', '-eprint(1)'], ['/usr/bin/python3.12', '-c', 'x'], ['perl5.36', '-e', '1'],
    ['deno1.4', 'eval', '1'],
  ]
  for (const argv of bypass) expect(validateCommand(argv, ROOT).ok).toBe(false)
})
test('cwd must be the project root; the model cannot pick another', () => {
  expect(validateCommand(['ls'], ROOT, ROOT)).toEqual({ ok: true })
  expect(validateCommand(['ls'], ROOT, '/etc').ok).toBe(false)
  expect(validateCommand(['ls'], ROOT, `${ROOT}/..`).ok).toBe(false)
})
test('project root must be absolute', () => {
  expect(validateCommand(['ls'], 'demo').ok).toBe(false)
})
test('runCommand rejects a denied argv before spawning', async () => {
  await expect(runCommand(['sh', '-c', 'echo hi'], { root: ROOT })).rejects.toBeInstanceOf(CommandDenied)
})

const waitFor = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
  return cond()
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('runs with shell:false: metacharacters are literal arguments', async () => {
  const r = await runCommand(['echo', 'a; echo PWNED'], { root: tmpdir(), source: { PATH: process.env.PATH } })
  expect(r.code).toBe(0)
  expect(r.stdout).toBe('a; echo PWNED\n')
})

test('child cwd is the project root', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-cwd-'))
  writeFileSync(join(dir, 'cwd.js'), 'console.log(process.cwd())')
  const r = await runCommand([process.execPath, join(dir, 'cwd.js')], { root: dir, source: { PATH: process.env.PATH } })
  expect(realpathSync(r.stdout.trim())).toBe(realpathSync(dir))
})

test('child env is the allowlist: HOME and secrets are not passed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-env-'))
  writeFileSync(join(dir, 'env.js'), 'console.log(JSON.stringify(Object.keys(process.env)))')
  const r = await runCommand([process.execPath, join(dir, 'env.js')], {
    root: dir,
    source: { PATH: process.env.PATH, LANG: 'en_US.UTF-8', HOME: '/Users/x', GH_TOKEN: 'g', ANTHROPIC_API_KEY: 'k' },
  })
  const keys: string[] = JSON.parse(r.stdout)
  expect(keys).toContain('PATH')
  for (const secret of ['HOME', 'GH_TOKEN', 'ANTHROPIC_API_KEY']) expect(keys).not.toContain(secret)
})

test('cancel kills the whole process group, including grandchildren', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-kill-'))
  const pidFile = join(dir, 'pid')
  writeFileSync(
    join(dir, 'spawner.js'),
    "const { spawn } = require('node:child_process'); const fs = require('node:fs');" +
      "const c = spawn('sleep', ['30'], { stdio: 'ignore' }); fs.writeFileSync(process.argv[2], String(c.pid));" +
      'setInterval(() => {}, 1000)',
  )
  const ac = new AbortController()
  const run = runCommand([process.execPath, join(dir, 'spawner.js'), pidFile], {
    root: dir,
    signal: ac.signal,
    source: { PATH: process.env.PATH },
  })
  expect(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').length > 0)).toBe(true)
  const grandchild = Number(readFileSync(pidFile, 'utf8'))
  expect(alive(grandchild)).toBe(true)
  ac.abort()
  const r = await run
  expect(r.cancelled).toBe(true)
  expect(await waitFor(() => !alive(grandchild))).toBe(true)
})

test('reports exit code and stderr for a failing argv', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-fail-'))
  writeFileSync(join(dir, 'fail.js'), "console.error('boom'); process.exit(3)")
  const r = await runCommand([process.execPath, join(dir, 'fail.js')], { root: dir, source: { PATH: process.env.PATH } })
  expect(r.code).toBe(3)
  expect(r.stderr).toContain('boom')
  expect(r.cancelled).toBe(false)
})
