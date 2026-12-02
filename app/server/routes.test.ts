import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from './index'

const keyPath = join(mkdtempSync(join(tmpdir(), 'fcr-')), 'key')
let sentAuth = ''
const fakeFetch = (async (_u: any, init: any) => {
  sentAuth = init.headers.authorization
  return Response.json({ model: 'm', choices: [{ message: { content: `echo ${sentAuth}` } }] })
}) as unknown as typeof fetch
const s = start(0, { keyPath, fetch: fakeFetch })
afterAll(() => s.server.stop(true))
const call = (path: string, method: string, body?: unknown) =>
  fetch(s.url + path, { method, headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json', origin: s.url }, body: body ? JSON.stringify(body) : undefined })

test('status reports no key, chat refuses without one', async () => {
  expect(await (await call('/api/status', 'GET')).json()).toEqual({ hasKey: false, model: 'flisk-wolf-chat' })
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
test('chat route serves the exact CSP and frame headers', async () => {
  const r = await call('/', 'GET')
  expect(r.headers.get('content-security-policy')).toBe(
    "default-src 'self'; script-src 'self'; img-src 'none'; connect-src 'self'; form-action 'none'; base-uri 'none'",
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
