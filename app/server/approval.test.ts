import { describe, expect, test } from 'bun:test'
import { request } from 'node:http'
import { APPROVAL_TTL_MS, canonicalJson, checkHost, checkOrigin, cookieExchange, payloadHash, startApprovalServer } from './approval'

const SECRET = 'a'.repeat(64)

function freePort(): number {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = probe.port as number
  probe.stop(true)
  return port
}

function boot(now = Date.now) {
  const port = freePort()
  const s = startApprovalServer({ port, secret: SECRET, now })
  const origin = `http://127.0.0.1:${port}`
  const payload = { tool: 'run_command', argv: ['bun', 'test'], cwd: '/repo' }
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, 'x-approval-nonce': SECRET, ...headers },
      body: JSON.stringify(body),
    })
  return { s, origin, port, payload, post, stop: () => s.server.stop(true) }
}

describe('minting', () => {
  test('approval ids are 128-bit hex and unique', () => {
    const { s, payload, stop } = boot()
    const ids = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const { approvalId } = s.mint(payload)
      expect(approvalId).toMatch(/^[0-9a-f]{32}$/)
      ids.add(approvalId)
    }
    expect(ids.size).toBe(200)
    stop()
  })

  test('canonical hash ignores key order and changes with content', () => {
    expect(payloadHash({ a: 1, b: { c: [1, 2], d: 'x' } })).toBe(payloadHash({ b: { d: 'x', c: [1, 2] }, a: 1 }))
    expect(payloadHash({ a: 1 })).not.toBe(payloadHash({ a: 2 }))
    expect(canonicalJson({ z: undefined, y: null })).toBe('{"y":null,"z":null}')
  })

  test('ttlMs option sets the expiry of minted approvals', () => {
    let clock = 5_000
    const port = freePort()
    const s = startApprovalServer({ port, secret: SECRET, now: () => clock, ttlMs: 1_000 })
    const { approvalId } = s.mint({ tool: 'run_command' })
    clock += 999
    expect(s.status(approvalId)).toBe('pending')
    clock += 1
    expect(s.status(approvalId)).toBe('expired')
    s.server.stop(true)
  })

  test('without ttlMs the default APPROVAL_TTL_MS applies', () => {
    let clock = 5_000
    const port = freePort()
    const s = startApprovalServer({ port, secret: SECRET, now: () => clock })
    const { approvalId } = s.mint({ tool: 'run_command' })
    clock += APPROVAL_TTL_MS - 1
    expect(s.status(approvalId)).toBe('pending')
    clock += 1
    expect(s.status(approvalId)).toBe('expired')
    s.server.stop(true)
  })

  test('expired and decided records are evicted so the record count stays bounded', () => {
    let clock = 1_000
    const port = freePort()
    const s = startApprovalServer({ port, secret: SECRET, now: () => clock, ttlMs: 1_000 })
    for (let i = 0; i < 5_000; i++) {
      s.mint({ i })
      clock += 1_000
    }
    expect(s.recordCount()).toBeLessThanOrEqual(4)
    s.server.stop(true)
  })
})

describe('approve and deny', () => {
  test('correct request approves once and the status is read back', async () => {
    const { s, payload, post, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    const res = await post('/approve', { approvalId, payloadSha256, nonce: SECRET })
    expect(res.status).toBe(200)
    expect(s.status(approvalId)).toBe('approved')
    stop()
  })

  test('deny path records denied', async () => {
    const { s, payload, post, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    expect((await post('/deny', { approvalId, payloadSha256, nonce: SECRET })).status).toBe(200)
    expect(s.status(approvalId)).toBe('denied')
    stop()
  })

  test('replay of a decided id is rejected', async () => {
    const { s, payload, post, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    await post('/approve', { approvalId, payloadSha256, nonce: SECRET })
    const again = await post('/deny', { approvalId, payloadSha256, nonce: SECRET })
    expect(again.status).toBe(409)
    expect(s.status(approvalId)).toBe('approved')
    stop()
  })

  test('stale payloadSha256 is rejected and the approval stays pending', async () => {
    const { s, payload, post, stop } = boot()
    const { approvalId } = s.mint(payload)
    const res = await post('/approve', { approvalId, payloadSha256: payloadHash({ other: 1 }), nonce: SECRET })
    expect(res.status).toBe(409)
    expect(s.status(approvalId)).toBe('pending')
    stop()
  })

  test('unknown id gets 404 and expired id gets 410', async () => {
    let clock = 1_000
    const { s, payload, post, stop } = boot(() => clock)
    const { approvalId, payloadSha256 } = s.mint(payload)
    expect((await post('/approve', { approvalId: 'f'.repeat(32), payloadSha256, nonce: SECRET })).status).toBe(404)
    clock += APPROVAL_TTL_MS
    expect((await post('/approve', { approvalId, payloadSha256, nonce: SECRET })).status).toBe(410)
    expect(s.status(approvalId)).toBe('expired')
    stop()
  })

  test('wrong nonce header or body nonce is rejected', async () => {
    const { s, payload, post, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    const bad = 'b'.repeat(64)
    expect((await post('/approve', { approvalId, payloadSha256, nonce: SECRET }, { 'x-approval-nonce': bad })).status).toBe(403)
    expect((await post('/approve', { approvalId, payloadSha256, nonce: bad })).status).toBe(403)
    expect(s.status(approvalId)).toBe('pending')
    stop()
  })

  test('form and text/plain posts are rejected with 415', async () => {
    const { s, payload, origin, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    const form = await fetch(`${origin}/approve`, {
      method: 'POST', headers: { origin, 'x-approval-nonce': SECRET, 'content-type': 'application/x-www-form-urlencoded' },
      body: `approvalId=${approvalId}`,
    })
    const text = await fetch(`${origin}/approve`, {
      method: 'POST', headers: { origin, 'x-approval-nonce': SECRET, 'content-type': 'text/plain' },
      body: JSON.stringify({ approvalId, payloadSha256, nonce: SECRET }),
    })
    expect(form.status).toBe(415)
    expect(text.status).toBe(415)
    expect(s.status(approvalId)).toBe('pending')
    stop()
  })
})

describe('cross-origin POST rejection (ADR-105 test a)', () => {
  test('a page on another localhost port cannot approve', async () => {
    const { s, payload, post, port, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    for (const origin of ['http://evil.test', 'http://localhost:' + port, 'http://127.0.0.1:1', 'null', 'https://127.0.0.1:' + port]) {
      const res = await post('/approve', { approvalId, payloadSha256, nonce: SECRET }, { origin })
      expect(res.status).toBe(403)
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
    }
    expect(s.status(approvalId)).toBe('pending')
    stop()
  })

  test('a POST with no Origin header is rejected', async () => {
    const { s, payload, port, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    const res = await fetch(`http://127.0.0.1:${port}/approve`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-approval-nonce': SECRET },
      body: JSON.stringify({ approvalId, payloadSha256, nonce: SECRET }),
    })
    expect(res.status).toBe(403)
    expect(s.status(approvalId)).toBe('pending')
    stop()
  })

  test('a cross-site Sec-Fetch-Site is rejected', async () => {
    const { s, payload, post, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    const res = await post('/approve', { approvalId, payloadSha256, nonce: SECRET }, { 'sec-fetch-site': 'cross-site' })
    expect(res.status).toBe(403)
    stop()
  })

  test('a preflight gets no CORS grant', async () => {
    const { origin, port, stop } = boot()
    const res = await fetch(`${origin}/approve`, {
      method: 'OPTIONS',
      headers: { origin: 'http://evil.test', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-approval-nonce,content-type' },
    })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(res.status).toBe(405)
    void port
    stop()
  })

  test('bad Host gets 403 on every route', async () => {
    const { port, stop } = boot()
    try {
      // Raw node:http so the Host header is sent exactly as written (fetch would normalise it).
      const sendRaw = (method: string, path: string) =>
        new Promise<number>((resolve) => {
          const req = request(
            {
              host: '127.0.0.1', port, method, path,
              headers: { host: 'evil.test', origin: `http://127.0.0.1:${port}`, 'x-approval-nonce': SECRET, 'content-type': 'application/json' },
            },
            (res) => { res.resume(); resolve(res.statusCode ?? 0) },
          )
          req.on('error', () => resolve(0))
          req.end(JSON.stringify({ approvalId: 'f'.repeat(32), payloadSha256: 'x', nonce: SECRET }))
        })
      expect(await sendRaw('POST', '/approve')).toBe(403)
      expect(await sendRaw('POST', '/deny')).toBe(403)
      expect(await sendRaw('GET', '/anything')).toBe(403)
      // The helper itself still returns 403 for a bad Host.
      const req = new Request(`http://127.0.0.1:${port}/approve`, { method: 'POST', headers: { host: 'evil.test' } })
      expect(checkHost(req, port)?.status).toBe(403)
    } finally {
      stop()
    }
  })
})

describe('exact Host and Origin helpers', () => {
  test('checkOrigin requires the exact origin string', () => {
    const port = 7777
    const ok = new Request('http://127.0.0.1:7777/x', { headers: { origin: 'http://127.0.0.1:7777' } })
    const bad = new Request('http://127.0.0.1:7777/x', { headers: { origin: 'http://127.0.0.1:7777.evil.test' } })
    expect(checkOrigin(ok, port)).toBeNull()
    expect(checkOrigin(bad, port)?.status).toBe(403)
  })
})

describe('cookie exchange (ADR-121 D3)', () => {
  test('one-time token becomes an HttpOnly SameSite=Strict cookie, then the token is dead', async () => {
    const port = freePort()
    const ex = cookieExchange(port)
    const origin = `http://127.0.0.1:${port}`
    const req = (token: string, o = origin) =>
      new Request(`${origin}/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: o, host: `127.0.0.1:${port}` },
        body: JSON.stringify({ token }),
      })
    const token = ex.launchToken
    const first = await ex.exchange(req(token))
    expect(first.status).toBe(200)
    const cookie = first.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/^fc_session=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/$/)
    expect(cookie).not.toContain(token)
    expect((await ex.exchange(req(token))).status).toBe(403)
    expect((await ex.exchange(req(token, 'http://evil.test'))).status).toBe(403)
  })

  test('verify accepts the issued cookie and rejects others', async () => {
    const port = freePort()
    const ex = cookieExchange(port)
    const origin = `http://127.0.0.1:${port}`
    const res = await ex.exchange(new Request(`${origin}/session`, {
      method: 'POST', headers: { origin, host: `127.0.0.1:${port}` }, body: JSON.stringify({ token: ex.launchToken }),
    }))
    const value = (res.headers.get('set-cookie') ?? '').split(';')[0]
    expect(ex.verify(new Request(origin, { headers: { cookie: value } }))).toBe(true)
    expect(ex.verify(new Request(origin, { headers: { cookie: 'fc_session=' + '0'.repeat(64) } }))).toBe(false)
    expect(ex.verify(new Request(origin))).toBe(false)
  })
})

describe('approval page and pending list', () => {
  test('serves the static page without the secret; /pending needs the nonce and lists the payload', async () => {
    const { s, origin, payload, post, stop } = boot()
    const { approvalId, payloadSha256 } = s.mint(payload)
    for (const p of ['/', '/approvals.js', '/approvals.css']) {
      const r = await fetch(`${origin}${p}`)
      expect(r.status).toBe(200)
      expect(r.headers.get('content-security-policy')).toContain("script-src 'self'")
      expect(await r.text()).not.toContain(SECRET)
    }
    expect((await fetch(`${origin}/pending`)).status).toBe(403)
    expect((await fetch(`${origin}/pending`, { headers: { 'x-approval-nonce': 'b'.repeat(64) } })).status).toBe(403)
    const list = await (await fetch(`${origin}/pending`, { headers: { 'x-approval-nonce': SECRET } })).json() as any
    expect(list.approvals[0]).toMatchObject({ approvalId, payloadSha256, payload })
    expect((await post('/deny', { approvalId, payloadSha256, nonce: SECRET })).status).toBe(200)
    expect((await post('/approve', { approvalId, payloadSha256, nonce: 'b'.repeat(64) }, { 'x-approval-nonce': 'b'.repeat(64) })).status).toBe(403)
    const after = await (await fetch(`${origin}/pending`, { headers: { 'x-approval-nonce': SECRET } })).json() as any
    expect(after.approvals).toEqual([])
    const second = s.mint(payload)
    expect((await post('/approve', { ...second, nonce: SECRET })).status).toBe(200)
    expect(s.status(second.approvalId)).toBe('approved')
    stop()
  })
})
