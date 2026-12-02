import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from './index'

const CSP = "default-src 'self'; script-src 'self'; img-src 'none'; connect-src 'self'; form-action 'none'; base-uri 'none'"
const s = start(0, { keyPath: join(mkdtempSync(join(tmpdir(), 'fcs-')), 'key') })
afterAll(() => { s.server.stop(true); s.approval.server.stop(true) })
const web = (name: string) => Bun.file(join(import.meta.dir, '..', 'web', name)).text()

test('index.html, js and css load without a token, with the security headers and types', async () => {
  for (const [path, type] of [['index.html', 'text/html'], ['app.js', 'text/javascript'], ['styles.css', 'text/css']] as const) {
    const r = await fetch(`${s.url}/${path}`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toContain(type)
    expect(r.headers.get('content-security-policy')).toBe(CSP)
    expect(r.headers.get('x-frame-options')).toBe('DENY')
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(await r.text()).toBe(await web(path))
  }
})

test('static files refuse a foreign Origin; unlisted paths and "/" stay behind the token', async () => {
  const denied = await fetch(`${s.url}/app.js`, { headers: { origin: 'http://evil.example' } })
  expect(denied.status).toBe(403)
  expect(denied.headers.get('content-security-policy')).toBe(CSP)
  expect(denied.headers.get('x-frame-options')).toBe('DENY')
  expect(denied.headers.get('cache-control')).toBe('no-store')
  expect((await fetch(`${s.url}/static.ts`)).status).toBe(403)
  expect((await fetch(`${s.url}/`)).status).toBe(403)
})

test('/api is 403 without a cookie or bearer token', async () => {
  expect((await fetch(`${s.url}/api/status`)).status).toBe(403)
})

test('session exchange sets an HttpOnly SameSite=Strict cookie that unlocks /api once', async () => {
  const bad = await fetch(`${s.url}/session`, { method: 'POST', headers: { origin: s.url, 'content-type': 'application/json' }, body: JSON.stringify({ token: 'nope' }) })
  expect(bad.status).toBe(403)
  const ok = await fetch(`${s.url}/session`, { method: 'POST', headers: { origin: s.url, 'content-type': 'application/json' }, body: JSON.stringify({ token: s.session.launchToken }) })
  expect(ok.status).toBe(200)
  const cookie = ok.headers.get('set-cookie') ?? ''
  expect(cookie).toMatch(/^fc_session=[0-9a-f]{64};/)
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('SameSite=Strict')
  const pair = cookie.split(';')[0]
  expect((await fetch(`${s.url}/api/status`, { headers: { cookie: pair } })).status).toBe(200)
  // The launch token is one-time: a second exchange is refused.
  const again = await fetch(`${s.url}/session`, { method: 'POST', headers: { origin: s.url, 'content-type': 'application/json' }, body: JSON.stringify({ token: s.session.launchToken }) })
  expect(again.status).toBe(403)
})

test('every module the page imports is in the static allowlist', async () => {
  const { readdirSync, readFileSync } = await import('node:fs')
  const { FILES } = await import('./static')
  const web = new URL('../web/', import.meta.url)
  const missing: string[] = []
  for (const f of readdirSync(web).filter((n) => n.endsWith('.js'))) {
    for (const m of readFileSync(new URL(f, web), 'utf8').matchAll(/from '\.\/([\w.-]+\.js)'/g)) {
      if (!FILES.has(`/${m[1]}`)) missing.push(`${f} -> ${m[1]}`)
    }
  }
  expect(missing).toEqual([])
})
