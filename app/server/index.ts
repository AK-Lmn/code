import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chat, type Msg } from '../../packages/core/src/provider'
import { loadKey, redact, saveKey } from '../../packages/core/src/keystore'
import { guard } from './guard'
import { handleGit } from './routes-git'

export interface Deps {
  keyPath?: string
  baseUrl?: string
  model?: string
  fetch?: typeof fetch
}

const HEADERS = {
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; script-src 'self'; img-src 'none'; connect-src 'self'; form-action 'none'; base-uri 'none'",
  'cache-control': 'no-store',
}
const json = (v: unknown, status = 200) => Response.json(v, { status, headers: HEADERS })

export function start(port = 0, deps: Deps = {}) {
  const keyPath = deps.keyPath ?? join(homedir(), '.flisk-code', 'key')
  const baseUrl = deps.baseUrl ?? 'https://inference.flisk.si'
  const model = deps.model ?? 'flisk-wolf-chat'
  const token = randomBytes(24).toString('hex')
  const opts = { port, token }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      const denied = guard(req, opts)
      if (denied) return denied
      const { pathname } = new URL(req.url)
      try {
        if (pathname === '/api/status' && req.method === 'GET') return json({ hasKey: loadKey(keyPath) !== null, model })
        if (pathname === '/api/key' && req.method === 'PUT') {
          const body = (await req.json()) as { key?: string }
          saveKey(keyPath, String(body.key ?? ''))
          return json({ ok: true }) // never echo the key
        }
        if (pathname === '/api/chat' && req.method === 'POST') {
          const key = loadKey(keyPath)
          if (!key) return json({ error: 'no key' }, 400)
          const body = (await req.json()) as { messages?: Msg[]; maxTokens?: number }
          if (!Array.isArray(body.messages) || body.messages.length === 0) return json({ error: 'messages required' }, 400)
          const r = await chat({ baseUrl, key, model, messages: body.messages, maxTokens: body.maxTokens, fetch: deps.fetch })
          return json({ text: redact(r.text, key), model: r.model }) // text only: no tools run in M0
        }
        if (pathname === '/api/git') return handleGit(req, opts)
        if (pathname === '/') return new Response('flisk-code', { headers: HEADERS })
        return json({ error: 'not found' }, 404)
      } catch (e) {
        let msg = (e as Error).message
        try { msg = redact(msg, loadKey(keyPath)) } catch { msg = 'error' }
        return json({ error: msg }, 400)
      }
    },
  })
  opts.port = server.port as number
  return { server, token, url: `http://127.0.0.1:${server.port}` }
}

if (import.meta.main) {
  const s = start(7777)
  // The launch token is never printed. Open the URL with the token in the fragment (#<token>) once; it is consumed on first use.
  console.log(`flisk-code on ${s.url}  (launch token issued; not printed; one-time, in the URL fragment)`)
}
