import { afterAll, expect, test } from 'bun:test'
import { start } from './index'

const s = start(0)
afterAll(() => s.server.stop(true))
const get = (h: Record<string, string>) => fetch(s.url, { headers: h })
const ok = { authorization: `Bearer ${s.token}` }

test('valid token passes with frame protections', async () => {
  const r = await get(ok)
  expect(r.status).toBe(200)
  expect(r.headers.get('x-frame-options')).toBe('DENY')
})
test('missing or wrong token is 403', async () => {
  expect((await get({})).status).toBe(403)
  expect((await get({ authorization: 'Bearer nope' })).status).toBe(403)
})
test('cross-origin is 403', async () => {
  expect((await get({ ...ok, origin: 'https://evil.example' })).status).toBe(403)
})
test('wrong Host is 403 (DNS rebinding)', async () => {
  const r = await fetch(`http://localhost:${new URL(s.url).port}`, { headers: ok })
  expect(r.status).toBe(403)
})
