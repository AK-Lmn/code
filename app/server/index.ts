import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { chat, type Msg } from '../../packages/core/src/provider'
import type { ChatFn } from '../../packages/core/src/loop'
import { withTextTools } from '../../packages/core/src/text-tools'
import { loadKey, redact, saveKey } from '../../packages/core/src/keystore'
import { createGoal, start as startGoal } from '../../packages/core/src/goal'
import { guard, type GuardOpts } from './guard'
import { cookieExchange, startApprovals } from './approval'
import { createAgentRuntime } from './agent-runtime'
import { createAgentRoutes } from './routes-agent'
import { serveFile, staticFor } from './static'
import { handleGit } from './routes-git'
import { listModels, loadSettings, saveSettings, validateSettings } from './provider-settings'

export interface Deps {
  keyPath?: string
  dataDir?: string
  baseUrl?: string
  model?: string
  fetch?: typeof fetch
  /** Project folder the agent may read and write. Defaults to the working directory. */
  projectRoot?: string
  /** Port for the approval origin; 0 picks a free one. */
  approvalPort?: number
  approvalPollMs?: number
}

const HEADERS = {
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; script-src 'self'; img-src 'none'; connect-src 'self'; form-action 'none'; base-uri 'none'",
  'cache-control': 'no-store',
}
const json = (v: unknown, status = 200) => Response.json(v, { status, headers: HEADERS })

export function start(port = 0, deps: Deps = {}) {
  const dataDir = deps.dataDir ?? join(homedir(), '.flisk-code')
  const keyPath = deps.keyPath ?? join(dataDir, 'key')
  const settingsPath = join(dataDir, 'provider.json')
  // Saved settings (from the app's dialog) win over the launcher defaults and flags.
  let provider = loadSettings(settingsPath, { baseUrl: deps.baseUrl ?? 'https://inference.flisk.si', model: deps.model ?? 'flisk-wolf-chat' })
  const token = randomBytes(24).toString('hex')
  // Browser sessions (ADR-121 D3). `cookies` is created once the port is known, below; requests arrive only after start() returns.
  const opts: GuardOpts = { port, token, session: (r) => cookies.verify(r) }

  // The approval origin is the only minter of approvals (ADR-105). Its secret leaves this process only in the
  // approvals link (URL fragment): printed by the launcher to the terminal only; no main-origin route serves it.
  const approvalSecret = randomBytes(24).toString('hex')
  const approval = startApprovals({ port: deps.approvalPort ?? 0, secret: approvalSecret })
  const approvalsLink = `${approval.url}/#${approvalSecret}`
  const chatFn: ChatFn = withTextTools(({ messages, tools }) => {
    const key = loadKey(keyPath)
    if (!key) return Promise.reject(new Error('no key'))
    return chat({ baseUrl: provider.baseUrl, key, model: provider.model, messages, tools, fetch: deps.fetch })
  })
  const runtime = createAgentRuntime({
    chat: chatFn,
    root: deps.projectRoot ?? process.cwd(),
    dataDir,
    approvals: approval,
    pollMs: deps.approvalPollMs,
  })
  // Key read for redaction only; a missing or unreadable key file redacts nothing extra.
  const safeKey = (): string | null => {
    try { return loadKey(keyPath) } catch { return null }
  }
  const agent = createAgentRoutes({
    openSession: runtime.openSession,
    goal: { createGoal, start: startGoal },
    undo: runtime.undo,
    approvals: { status: approval.status },
    journalDir: dataDir,
    projectRoot: deps.projectRoot ?? process.cwd(),
    runTurn: runtime.runTurn,
    log: (line) => console.error(redact(line, safeKey())),
  })

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      const { pathname } = new URL(req.url)
      const pub = await staticFor(req, pathname, opts.port, HEADERS)
      if (pub) return pub
      // One-time launch token -> HttpOnly SameSite=Strict cookie. Host and Origin are checked inside exchange().
      if (pathname === '/session' && req.method === 'POST') return cookies.exchange(req)
      const denied = guard(req, opts)
      if (denied) return denied
      const routed = await agent(req)
      if (routed) return routed
      try {
        if (pathname === '/api/status' && req.method === 'GET') return json({ hasKey: loadKey(keyPath) !== null, model: provider.model, baseUrl: provider.baseUrl, project: basename(deps.projectRoot ?? process.cwd()) })
        if (pathname === '/api/key' && req.method === 'PUT') {
          const body = (await req.json()) as { key?: string }
          saveKey(keyPath, String(body.key ?? ''))
          return json({ ok: true }) // never echo the key
        }
        if (pathname === '/api/settings' && req.method === 'PUT') {
          const body = (await req.json()) as { baseUrl?: unknown; model?: unknown }
          const checked = validateSettings(body, provider)
          if (!checked.ok) return json({ error: checked.error }, 400)
          saveSettings(settingsPath, checked.value)
          provider = checked.value
          return json({ ok: true, ...provider })
        }
        if (pathname === '/api/models' && req.method === 'GET') {
          const key = loadKey(keyPath)
          if (!key) return json({ error: 'no key' }, 400)
          try {
            return json({ models: await listModels(provider.baseUrl, key, deps.fetch) })
          } catch (e) {
            return json({ error: redact((e as Error).message, key) }, 502)
          }
        }
        if (pathname === '/api/chat' && req.method === 'POST') {
          const key = loadKey(keyPath)
          if (!key) return json({ error: 'no key' }, 400)
          const body = (await req.json()) as { messages?: Msg[]; maxTokens?: number }
          if (!Array.isArray(body.messages) || body.messages.length === 0) return json({ error: 'messages required' }, 400)
          const r = await chat({ baseUrl: provider.baseUrl, key, model: provider.model, messages: body.messages, maxTokens: body.maxTokens, fetch: deps.fetch })
          return json({ text: redact(r.text, key), model: r.model }) // text only: no tools run in M0
        }
        if (pathname === '/api/git') return handleGit(req, opts, { repo: deps.projectRoot ?? process.cwd() })
        if (pathname === '/') return serveFile('astryx.html', HEADERS)
        return json({ error: 'not found' }, 404)
      } catch (e) {
        let msg = (e as Error).message
        try { msg = redact(msg, loadKey(keyPath)) } catch { msg = 'error' }
        return json({ error: msg }, 400)
      }
    },
  })
  opts.port = server.port as number
  const cookies = cookieExchange(opts.port)
  return {
    server,
    token,
    url: `http://127.0.0.1:${server.port}`,
    /** session.launchToken goes in the URL fragment only; POST /session with {token} exchanges it once for the cookie. */
    session: cookies,
    approval: { server: approval.server, url: approval.url, secret: approvalSecret, link: approvalsLink },
  }
}

if (import.meta.main) {
  const s = start(7777)
  // The launch token travels only in the URL fragment (never the query string). It is one-time: exchanged at POST /session.
  console.log(`flisk-code on ${s.url}/astryx.html#${s.session.launchToken}  (one-time launch link)`)
  console.log(`approvals: ${s.approval.link}  (open to approve or deny agent actions)`)
}
