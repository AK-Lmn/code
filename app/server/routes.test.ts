import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from './index'
import type { GitRead } from '../../packages/core/src/git-panel'
import { handleGit } from './routes-git'
import { ASTRYX_STYLE_HASHES } from './static'

const keyPath = join(mkdtempSync(join(tmpdir(), 'fcr-')), 'key')
let sentAuth = ''
const fakeFetch = (async (_u: any, init: any) => {
  sentAuth = init.headers.authorization
  return Response.json({ model: 'm', choices: [{ message: { content: `echo ${sentAuth}` } }] })
}) as unknown as typeof fetch
const s = start(0, { keyPath, fetch: fakeFetch, dataDir: mkdtempSync(join(tmpdir(), 'fcr-data-')) })
afterAll(() => s.server.stop(true))
const call = (path: string, method: string, body?: unknown) =>
  fetch(s.url + path, { method, headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json', origin: s.url }, body: body ? JSON.stringify(body) : undefined })

test('status reports no key, chat refuses without one', async () => {
  expect(await (await call('/api/status', 'GET')).json()).toEqual({ hasKey: false, active: 'flisk', model: 'flisk-wolf-chat', baseUrl: 'https://inference.flisk.si', providers: expect.any(Array), project: expect.any(String) })
  expect((await call('/api/chat', 'POST', { messages: [{ role: 'user', content: 'hi' }] })).status).toBe(400)
})
test('PUT key stores it without echoing; chat uses it and redacts it from output', async () => {
  const put = await call('/api/key', 'PUT', { key: 'fi-secret123456' })
  expect(await put.text()).not.toContain('secret')
  expect(readFileSync(keyPath, 'utf8')).toBe('fi-secret123456')
  const r = await (await call('/api/chat', 'POST', { messages: [{ role: 'user', content: 'hi' }] })).json()
  expect(sentAuth).toBe('Bearer fi-secret123456')
  expect(JSON.stringify(r)).not.toContain('fi-secret123456')
})
test('a JSON body that is not an object is a 400 with a clear message, not a raw TypeError', async () => {
  const raw = (path: string, body: string) =>
    fetch(s.url + path, { method: 'PUT', headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json', origin: s.url }, body })
  for (const path of ['/api/key', '/api/settings']) {
    for (const body of ['null', '[]', '"text"', '42']) {
      const res = await raw(path, body)
      const err = ((await res.json()) as { error: string }).error
      expect(res.status).toBe(400)
      expect(err).toBe('body must be a JSON object')
    }
  }
  const chat = await fetch(s.url + '/api/chat', { method: 'POST', headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json', origin: s.url }, body: 'null' })
  expect(chat.status).toBe(400)
  expect(((await chat.json()) as { error: string }).error).not.toContain('evaluating')
})
test('chat route serves the exact CSP and frame headers', async () => {
  const r = await call('/', 'GET')
  expect(r.headers.get('content-security-policy')).toBe(
    "default-src 'self'; script-src 'self'; img-src 'none'; connect-src 'self'; form-action 'none'; base-uri 'none'" +
      `; style-src 'self' ${ASTRYX_STYLE_HASHES.map((h) => `'${h}'`).join(' ')}`,
  )
  expect(r.headers.get('x-frame-options')).toBe('DENY')
  expect(r.headers.get('cache-control')).toBe('no-store')
})
test('API responses carry the same CSP header', async () => {
  const r = await call('/api/status', 'GET')
  expect(r.headers.get('content-security-policy')).toBe(
    "default-src 'self'; script-src 'self'; img-src 'none'; connect-src 'self'; form-action 'none'; base-uri 'none'",
  )
})
test('bad key format and empty messages are rejected; unknown route 404', async () => {
  expect((await call('/api/key', 'PUT', { key: 'x y' })).status).toBe(400)
  expect((await call('/api/chat', 'POST', { messages: [] })).status).toBe(400)
  expect((await call('/nope', 'GET')).status).toBe(404)
})

describe('routes git', () => {
const token = 'test-token-value'
const fakeRead: GitRead = async (call) => {
  if (call.sub === 'status') return { ok: true, stdout: '## main...origin/main [ahead 2]\n M src/a.ts\n?? notes.txt\n', sensitive: [] }
  if (call.sub === 'branch') return { ok: true, stdout: 'main\n', sensitive: [] }
  if (call.sub === 'diff') return { ok: true, stdout: '3\t1\tsrc/a.ts\n', sensitive: [] }
  return { ok: false, reason: 'unexpected', sensitive: [] }
}

// Serves handleGit on a loopback port, so the real Host header and the guard run as in index.ts.
function serve(read?: GitRead, repo?: string) {
  const opts = { port: 0, token }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (req) => handleGit(req, opts, { read, repo }),
  })
  opts.port = server.port as number
  return { server, url: `http://127.0.0.1:${server.port}` }
}

const servers: { stop(force?: boolean): void }[] = []
afterAll(() => servers.forEach((s) => s.stop(true)))

test('GET /api/git returns the panel data as JSON with the fake read', async () => {
  const s = serve(fakeRead)
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', {
    headers: { authorization: `Bearer ${token}`, origin: s.url },
  })
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  const body = (await res.json()) as any
  expect(body.ok).toBe(true)
  expect(body.branch).toBe('main')
  expect(body.ahead).toBe(2)
  expect(body.behind).toBe(0)
  expect(body.files.map((f: any) => f.path)).toEqual(['src/a.ts', 'notes.txt'])
  expect(body.files[0]).toMatchObject({ status: 'modified', added: 3, deleted: 1, untracked: false })
  expect(body.files[1]).toMatchObject({ status: 'untracked', untracked: true })
  expect(body.totals).toEqual({ files: 2, added: 3, deleted: 1 })
  expect(body.commitDraft).toContain('Update 2 files')
})

test('a request without the token is refused', async () => {
  const s = serve(fakeRead)
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', { headers: { origin: s.url } })
  expect(res.status).toBe(403)
  expect(await res.text()).toBe('no token')
})

test('a wrong token is refused', async () => {
  const s = serve(fakeRead)
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', { headers: { authorization: 'Bearer nope', origin: s.url } })
  expect(res.status).toBe(403)
})

test('a foreign Origin is refused even with the token', async () => {
  const s = serve(fakeRead)
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', {
    headers: { authorization: `Bearer ${token}`, origin: 'http://evil.example' },
  })
  expect(res.status).toBe(403)
  expect(await res.text()).toBe('bad origin')
})

test('a non-GET method is refused with 405 and runs no git call', async () => {
  let calls = 0
  const s = serve(async () => {
    calls++
    return { ok: true, stdout: '', sensitive: [] }
  })
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, origin: s.url },
    body: '{}',
  })
  expect(res.status).toBe(405)
  expect(calls).toBe(0)
})

test('a failed git call comes back as ok false with its reason, not a 500', async () => {
  const s = serve(async (call) =>
    call.sub === 'status' ? { ok: false, reason: 'not a git repository', sensitive: [] } : { ok: true, stdout: '', sensitive: [] },
  )
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', { headers: { authorization: `Bearer ${token}`, origin: s.url } })
  expect(res.status).toBe(200)
  const body = (await res.json()) as any
  expect(body).toEqual({ ok: false, reason: 'status: not a git repository', sensitive: [] })
})

test('a read that throws becomes an ok false body, the route still answers', async () => {
  const s = serve(async () => {
    throw new Error('spawn failed')
  })
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', { headers: { authorization: `Bearer ${token}`, origin: s.url } })
  expect(res.status).toBe(200)
  expect(((await res.json()) as any).ok).toBe(false)
})

test('a real repo with one modified and one untracked file, through the git_read wrapper', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'git-route-'))
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
    GIT_CONFIG_GLOBAL: '/dev/null',
  }
  const run = (...args: string[]) => Bun.spawnSync(['git', ...args], { cwd: repo, env })
  run('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'hello\n')
  run('add', 'a.txt')
  run('commit', '-q', '-m', 'init')
  writeFileSync(join(repo, 'a.txt'), 'hello\nworld\n')
  writeFileSync(join(repo, 'b.txt'), 'new\n')

  const s = serve(undefined, repo)
  servers.push(s.server)
  const res = await fetch(s.url + '/api/git', { headers: { authorization: `Bearer ${token}`, origin: s.url } })
  const body = (await res.json()) as any
  expect(body.ok).toBe(true)
  expect(body.branch).toBe('main')
  const a = body.files.find((f: any) => f.path === 'a.txt')
  const b = body.files.find((f: any) => f.path === 'b.txt')
  expect(a).toMatchObject({ status: 'modified', added: 1, deleted: 0 })
  expect(b).toMatchObject({ status: 'untracked', untracked: true })
})
})
test('status reports the project folder basename only', async () => {
  const b = (await (await call('/api/status', 'GET')).json()) as { project: string }
  expect(b.project).not.toContain('/')
  expect(b.project.length).toBeGreaterThan(0)
})
test('/api/git follows projectRoot, not the process cwd', async () => {
  const mk = () => mkdtempSync(join(tmpdir(), 'proj-'))
  const repo = mk()
  Bun.spawnSync(['git', 'init', '-q', '-b', 'master'], { cwd: repo })
  writeFileSync(join(repo, 'add.ts'), 'x\n')
  for (const [dir, check] of [[repo, (b: any) => { expect(b.branch).toBe('master'); expect(b.files.map((f: any) => f.path)).toContain('add.ts') }], [mk(), (b: any) => expect(b.ok).toBe(false)]] as const) {
    const p = start(0, { keyPath, fetch: fakeFetch, projectRoot: dir })
    try {
      check(await (await fetch(p.url + '/api/git', { headers: { authorization: `Bearer ${p.token}`, origin: p.url } })).json())
    } finally { p.server.stop(true) }
  }
})
