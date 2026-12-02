// Plan G2 hostile-origin suite (ADR-121 D1, D2, D3). Exercises the current server in index.ts.
// Cases the current server does not yet reject are test.todo, pointing at ADR-121; no check is weakened.
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, existsSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from './index'

const keyPath = join(mkdtempSync(join(tmpdir(), 'fcr-hostile-')), 'key')
const s = start(0, { keyPath, fetch: (async () => Response.json({ model: 'm', choices: [] })) as unknown as typeof fetch })
afterAll(() => s.server.stop(true))

const port = Number(new URL(s.url).port)
const good = { authorization: `Bearer ${s.token}` }

// Raw HTTP so the Host header can be set exactly (fetch would normalise it to the URL host).
function raw(opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) {
  return new Promise<{ status: number }>((resolve) => {
    const req = request(
      { host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path ?? '/', headers: opts.headers ?? {} },
      (res) => { res.resume(); resolve({ status: res.statusCode ?? 0 }) },
    )
    req.on('error', () => resolve({ status: 0 })) // connection refused or reset counts as rejected
    req.end(opts.body)
  })
}
const put = (headers: Record<string, string>, key = 'fi-hostile-key-123') =>
  raw({ method: 'PUT', path: '/api/key', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ key }) })

test('1. wrong Host (evil.test) is 403 even with a valid token', async () => {
  expect((await raw({ headers: { ...good, host: 'evil.test' } })).status).toBe(403)
})

test('2. localhost and 127.0.0.1 are both accepted; a localhost.evil.test name is 403', async () => {
  expect((await raw({ headers: { ...good, host: `localhost:${port}` } })).status).toBe(200)
  expect((await raw({ headers: { ...good, host: `127.0.0.1:${port}` } })).status).toBe(200)
  expect((await raw({ headers: { ...good, host: `localhost.evil.test:${port}` } })).status).toBe(403)
})
test.todo('2b. the non-canonical host name redirects to the canonical one; no redirect exists yet (ADR-121 D1 open question)')

test('3. evil Origin is 403 on a GET with a valid token', async () => {
  expect((await raw({ headers: { ...good, host: `127.0.0.1:${port}`, origin: 'http://evil.test' } })).status).toBe(403)
})

test('4. null Origin on POST (PUT /api/key) is 403 and writes no key', async () => {
  expect((await put({ ...good, host: `127.0.0.1:${port}`, origin: 'null' })).status).toBe(403)
  expect(existsSync(keyPath)).toBe(false)
})

test('5. missing token is 403', async () => {
  expect((await raw({ headers: { host: `127.0.0.1:${port}` } })).status).toBe(403)
})

test('6. wrong token is 403', async () => {
  expect((await raw({ headers: { host: `127.0.0.1:${port}`, authorization: 'Bearer not-the-token' } })).status).toBe(403)
})

test('7. DNS-rebinding name (127.0.0.1.nip.io) as Host is 403', async () => {
  expect((await raw({ headers: { ...good, host: `127.0.0.1.nip.io:${port}` } })).status).toBe(403)
})

test('8. trailing-dot host (127.0.0.1.:port) is 403', async () => {
  expect((await raw({ headers: { ...good, host: `127.0.0.1.:${port}` } })).status).toBe(403)
})

test('9. oversized header (64 KB Cookie) is refused by the server (431) or the connection closes, even with a valid token', async () => {
  const r = await raw({ headers: { ...good, host: `127.0.0.1:${port}`, cookie: `x=${'a'.repeat(64 * 1024)}` } })
  expect(r.status === 0 || r.status === 431).toBe(true)
})

test('10. cross-origin PUT /api/key is 403 and writes no key', async () => {
  const r = await put({ ...good, host: `127.0.0.1:${port}`, origin: 'http://evil.test', 'sec-fetch-site': 'cross-site' })
  expect(r.status).toBe(403)
  expect(existsSync(keyPath)).toBe(false)
})

test('11. SSE-like GET without token is 403', async () => {
  expect((await raw({ path: '/api/events', headers: { host: `127.0.0.1:${port}` } })).status).toBe(403)
})
test.todo('11b. SSE with a valid bearer token but no session cookie is 401 (ADR-121 D3): no cookie exchange or SSE route exists yet')
