import { afterAll, expect, test } from 'bun:test'
import { start } from './index'
import { guard } from './guard'

const s = start(0)
afterAll(() => s.server.stop(true))
const get = (h: Record<string, string>) => fetch(s.url, { headers: h })
const ok = { authorization: `Bearer ${s.token}` }

// Unit tests call guard() directly, so Host and Origin values can be set exactly.
const o = { port: 7777, token: 'tok' }
const bearer = { authorization: 'Bearer tok' }
const req = (method: string, headers: Record<string, string>) =>
  new Request('http://127.0.0.1:7777/api/key', { method, headers })
const mut = { ...bearer, origin: 'http://127.0.0.1:7777' }
const status = (r: Request) => guard(r, o)?.status ?? null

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
  expect(status(req('GET', { ...bearer, host: 'evil.test:7777' }))).toBe(403)
  expect(status(req('GET', { ...bearer, host: 'localhost.evil.test:7777' }))).toBe(403)
  expect(status(req('GET', { ...bearer, host: '127.0.0.1.nip.io:7777' }))).toBe(403)
})
test('Host must be exact: allowed names pass, variants and other ports fail', () => {
  expect(status(req('GET', { ...bearer, host: '127.0.0.1:7777' }))).toBeNull()
  expect(status(req('GET', { ...bearer, host: 'localhost:7777' }))).toBeNull()
  for (const host of ['127.0.0.1.:7777', 'localhost.:7777', 'LOCALHOST:7777', 'Localhost:7777', '127.0.0.1:7778', '127.0.0.1', '']) {
    expect(status(req('GET', { ...bearer, host }))).toBe(403)
  }
})
test('GET with valid token and allowed Origin still passes', () => {
  expect(status(req('GET', { ...bearer, host: '127.0.0.1:7777', origin: 'http://127.0.0.1:7777' }))).toBeNull()
  expect(status(req('GET', { ...bearer, host: 'localhost:7777', origin: 'http://localhost:7777' }))).toBeNull()
})
test('GET Origin must be exact: null, other hosts, schemes and case fail', () => {
  for (const origin of ['null', 'http://evil.test:7777', 'https://127.0.0.1:7777', 'http://LOCALHOST:7777', 'http://127.0.0.1:7778']) {
    expect(status(req('GET', { ...bearer, host: '127.0.0.1:7777', origin }))).toBe(403)
  }
})
test('mutating methods without Origin are 403', () => {
  for (const method of ['POST', 'PUT', 'DELETE']) {
    expect(status(req(method, { ...bearer, host: '127.0.0.1:7777' }))).toBe(403)
    expect(status(req(method, { ...bearer, host: '127.0.0.1:7777', origin: 'null' }))).toBe(403)
  }
})
test('mutating methods with allowed Origin and token pass', () => {
  for (const method of ['POST', 'PUT', 'DELETE']) {
    expect(status(req(method, { ...mut, host: '127.0.0.1:7777' }))).toBeNull()
    expect(status(req(method, { ...mut, host: 'localhost:7777', origin: 'http://localhost:7777' }))).toBeNull()
  }
})
test('mutating methods reject cross-site and same-site Sec-Fetch-Site', () => {
  for (const site of ['cross-site', 'same-site']) {
    expect(status(req('POST', { ...mut, host: '127.0.0.1:7777', 'sec-fetch-site': site }))).toBe(403)
  }
  for (const site of ['same-origin', 'none']) {
    expect(status(req('POST', { ...mut, host: '127.0.0.1:7777', 'sec-fetch-site': site }))).toBeNull()
  }
})
test('mutating methods need a valid token even with a good Origin', () => {
  expect(status(req('POST', { origin: 'http://127.0.0.1:7777', host: '127.0.0.1:7777' }))).toBe(403)
  expect(status(req('POST', { ...mut, host: '127.0.0.1:7777', authorization: 'Bearer nope' }))).toBe(403)
})
test('mutating request without Origin is 403 over the real server', async () => {
  const r = await fetch(s.url, { method: 'POST', headers: ok })
  expect(r.status).toBe(403)
})
