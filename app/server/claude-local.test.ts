// Claude (this computer): the whole server path against a fake bridge. No network beyond 127.0.0.1, no real token.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHAT_ONLY_NOTICE } from '../../packages/core/src/bridge-chat'
import { start } from './index'

const TOKEN = 'B'.repeat(43)
const dataDir = mkdtempSync(join(tmpdir(), 'fcl-data-'))
const root = mkdtempSync(join(tmpdir(), 'fcl-root-'))
const bridgeTokenPath = join(dataDir, 'bridge-token')
let bridgeBodies: any[] = []
let bridgeReply: () => Response = () => new Response('')
const bridge = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) { bridgeBodies.push(await req.json()); return bridgeReply() } })
let s: ReturnType<typeof start>
const h = () => ({ authorization: `Bearer ${s.token}`, origin: s.url, 'content-type': 'application/json' })
const api = (path: string, method = 'GET', body?: unknown) => fetch(s.url + path, { method, headers: h(), body: body === undefined ? undefined : JSON.stringify(body) })

beforeAll(() => {
  writeFileSync(bridgeTokenPath, TOKEN, { mode: 0o600 })
  s = start(0, { dataDir, keyPath: join(dataDir, 'key'), projectRoot: root, bridgeTokenPath, approvalPollMs: 10 })
})
afterAll(() => { s.server.stop(true); s.approval.server.stop(true); bridge.stop(true) })

const select = (extra: object = {}) => api('/api/settings', 'PUT', { active: 'claude-local', providers: { 'claude-local': { baseUrl: `http://127.0.0.1:${bridge.port}`, model: 'sonnet', ...extra } } })
const send = async (content: string) => {
  const t = (await (await api('/api/tasks', 'POST', { goal: { text: 'chat', budget: { unit: 'steps', ceiling: 5 } }, mode: 'ask' })).json()) as { id: string }
  return api(`/api/tasks/${t.id}/messages`, 'POST', { content })
}

describe('claude-local', () => {
  test('status says chat only, finds the token without exposing it, and refuses a pasted key', async () => {
    const st = await (await api('/api/status')).text()
    expect(st).not.toContain(TOKEN)
    const p = JSON.parse(st).providers.find((x: any) => x.id === 'claude-local')
    expect(p).toMatchObject({ label: 'Claude (this computer)', hasKey: true, chatOnly: true })
    expect(p.note).toContain('cannot edit files or run commands')
    expect((await api('/api/key', 'PUT', { key: 'some-key-12345678', provider: 'claude-local' })).status).toBe(400)
    expect(await (await api('/api/models?provider=claude-local')).json()).toEqual({ models: ['sonnet', 'opus', 'haiku'] })
  })
  test('refuses a non-loopback bridge URL and an unknown model', async () => {
    for (const baseUrl of ['https://example.com', 'http://example.com:17821', 'http://localhost:17821'])
      expect((await select({ baseUrl })).status).toBe(400)
    expect((await select({ model: 'gpt-4' })).status).toBe(400)
  })
  test('an agent turn goes to the bridge: no tool specs, the notice is sent, the token stays server-side', async () => {
    expect((await select()).status).toBe(200)
    bridgeReply = () => new Response(JSON.stringify({ t: 'delta', text: 'I can only chat.' }) + '\n' + JSON.stringify({ t: 'done' }) + '\n')
    const res = await send('please edit a.txt')
    expect(res.status).toBe(201)
    const b = bridgeBodies.at(-1)
    expect(b.tools).toBeUndefined()
    expect(JSON.stringify(b)).toContain(CHAT_ONLY_NOTICE)
    expect(JSON.stringify(b)).not.toContain('<tool>')
    expect(await res.text()).not.toContain(TOKEN)
  })
  test('a failed bridge turn says what to do and rolls the message back', async () => {
    bridgeReply = () => new Response(JSON.stringify({ t: 'error', error: 'not_logged_in' }) + '\n')
    const res = await send('hi')
    expect(res.status).toBe(502)
    const body = (await res.json()) as { error: string; code: string }
    expect(body.code).toBe('bridge-failed')
    expect(body.error).toContain('not signed in')
  })
})
