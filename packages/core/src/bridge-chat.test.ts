import { afterAll, describe, expect, test } from 'bun:test'
import { bridgeChat, BridgeError, CHAT_ONLY_NOTICE, isBridgeUrl, toBridgeMessages } from './bridge-chat'

const TOKEN = 'T0ken_abcdefghijklmnopqrstuvwxyz0123456789ABC'
let reply: () => Response = () => new Response('')
let seen: { host: string | null; origin: string | null; auth: string | null; body: any } = { host: null, origin: null, auth: null, body: null }
// A fake bridge that keeps the real one's Host, Origin and token checks.
const fake = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    seen = { host: req.headers.get('host'), origin: req.headers.get('origin'), auth: req.headers.get('authorization'), body: await req.json() }
    if (seen.host !== `127.0.0.1:${fake.port}` || seen.origin !== 'http://127.0.0.1:4999') return Response.json({ error: 'forbidden' }, { status: 403 })
    if (seen.auth !== `Bearer ${TOKEN}`) return Response.json({ error: 'unpaired' }, { status: 401 })
    return reply()
  },
})
afterAll(() => fake.stop(true))
const url = `http://127.0.0.1:${fake.port}`
const nd = (...evs: object[]) => new Response(evs.map((e) => JSON.stringify(e)).join('\n') + '\n')
const ask = (over: Partial<Parameters<typeof bridgeChat>[0]> = {}) => bridgeChat({ origin: 'http://127.0.0.1:4999', baseUrl: url, token: TOKEN, model: 'sonnet', messages: [{ role: 'user', content: 'hi' }], ...over })

describe('bridgeChat', () => {
  test('joins deltas, sends the exact Host, Origin and bearer, no tools, and returns no tool calls', async () => {
    reply = () => nd({ t: 'delta', text: 'Hel' }, { t: 'delta', text: 'lo' }, { t: 'done' })
    const r = await ask()
    expect(r).toEqual({ text: 'Hello', toolCalls: [], model: 'sonnet' })
    expect(seen.body.login).toBe('claude')
    expect(seen.body.tools).toBeUndefined()
    expect(seen.body.messages[0].content).toContain(CHAT_ONLY_NOTICE)
  })
  test('maps bridge failures to InferenceError kinds without leaking the token', async () => {
    const kinds: [Response, string][] = [
      [nd({ t: 'error', error: 'not_logged_in' }), 'auth'],
      [nd({ t: 'error', error: 'timeout' }), 'network'],
      [nd({ t: 'error', error: 'failed' }), 'server'],
      [Response.json({ error: 'busy' }, { status: 429 }), 'rate-limit'],
      [Response.json({ error: 'unpaired' }, { status: 401 }), 'auth'],
      [nd({ t: 'delta', text: 'cut off' }), 'protocol'],
    ]
    for (const [res, kind] of kinds) {
      reply = () => res.clone()
      const e = await ask().catch((x) => x)
      expect(e).toBeInstanceOf(BridgeError)
      expect(e.name).toBe('InferenceError')
      expect(e.kind).toBe(kind)
      expect(e.message + e.hint).not.toContain(TOKEN)
    }
  })
  test('a bridge that is not running is a network error that says what to start', async () => {
    const dead = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const gone = `http://127.0.0.1:${dead.port}`
    dead.stop(true)
    const e = await ask({ baseUrl: gone }).catch((x) => x)
    expect(e.kind).toBe('network')
    expect(e.hint).toContain('bridge')
  })
  test('a wrong token is refused by the bridge (401 becomes auth)', async () => {
    const e = await ask({ token: 'x'.repeat(43) }).catch((x) => x)
    expect(e.kind).toBe('auth')
  })
  test('refuses a non-loopback or non-http URL before any request, and an unknown model', async () => {
    let called = false
    const f = (async () => { called = true; return new Response('') }) as unknown as typeof fetch
    for (const bad of ['https://127.0.0.1:17821', 'http://localhost:17821', 'http://example.com:17821', 'http://[::1]:17821', 'http://127.0.0.1:17821/v1', 'http://u:p@127.0.0.1:1'])
      expect((await ask({ baseUrl: bad, fetch: f }).catch((x) => x)).kind).toBe('client')
    expect((await ask({ model: 'gpt-4', fetch: f }).catch((x) => x)).kind).toBe('client')
    expect(called).toBe(false)
  })
  test('does not follow a redirect with the token', async () => {
    let followed = false
    const f = (async (_u: unknown, init: RequestInit) => { expect(init.redirect).toBe('error'); followed = true; return nd({ t: 'done' }) }) as unknown as typeof fetch
    await ask({ fetch: f })
    expect(followed).toBe(true)
  })
})

describe('isBridgeUrl', () => {
  test('accepts only http://127.0.0.1:<port>', () => {
    expect(isBridgeUrl('http://127.0.0.1:17821')).toBe(true)
    expect(isBridgeUrl('http://127.0.0.1:17821/')).toBe(true)
    expect(isBridgeUrl('http://127.0.0.2:17821')).toBe(false)
    expect(isBridgeUrl('nope')).toBe(false)
  })
})

describe('toBridgeMessages', () => {
  test('puts the chat-only notice first, folds system notes in, and ends on the user turn', () => {
    const m = toBridgeMessages([{ role: 'system', content: 'be brief' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }])
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'user'])
    expect(m[0].content.startsWith(CHAT_ONLY_NOTICE)).toBe(true)
    expect(m[0].content).toContain('be brief')
  })
  test('drops the oldest turns past the bridge limits and never starts on an assistant turn', () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), content: String(i) })).concat({ role: 'user', content: 'last' })
    const m = toBridgeMessages(many)
    expect(m.length).toBeLessThanOrEqual(40)
    expect(m[0].role).toBe('user')
    expect(m.at(-1)!.content).toBe('last')
    const big = toBridgeMessages([{ role: 'user', content: 'x'.repeat(150_000) }, { role: 'assistant', content: 'y'.repeat(100_000) }, { role: 'user', content: 'q' }])
    expect(big.reduce((n, t) => n + t.content.length, 0)).toBeLessThanOrEqual(200_000)
  })
})

describe('bridgeChat origin', () => {
  test('refuses to send without Flisk Code\'s own loopback origin (never borrows the inference origin)', async () => {
    await expect(ask({ origin: 'https://inference.flisk.si' })).rejects.toThrow(/own http:\/\/127\.0\.0\.1/)
  })
})
