// Chat-only client for the local AI bridge (flisk-inference bridge/ai-bridge.mjs, ADR 0002 there).
// The bridge runs the person's own signed-in `claude` with every tool off, so this backend cannot edit files or run
// commands. It sends no tool specs and never returns tool calls. The bearer token is read by the caller from the
// bridge's token file and goes only to a 127.0.0.1 URL; it never reaches the browser.
import { InferenceError, type Msg, type Reply } from './provider'

export const BRIDGE_MODELS = ['sonnet', 'opus', 'haiku'] as const
export const BRIDGE_TIMEOUT_MS = 120_000
const MAX_MESSAGES = 40 // the bridge's own limits
const MAX_CHARS = 200_000

// Said to the model on every call, so it never claims it changed a file or ran a command.
export const CHAT_ONLY_NOTICE = 'This is a plain chat. You cannot read or edit files, run commands or browse the web here. Never say or imply that you did; if the user asks for that, say plainly that this connection cannot do it.'

/** An InferenceError whose `hint` is a safe sentence for the person (it never holds a token or a reply body). */
export class BridgeError extends InferenceError {
  hint: string
  constructor(kind: InferenceError['kind'], hint: string, status?: number) {
    super(kind, `claude-local: ${hint}`, status)
    this.hint = hint
  }
}

/** Only the exact loopback address the bridge listens on: its Host check rejects any other name. */
export function isBridgeUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.username === '' && u.password === '' && (u.pathname === '/' || u.pathname === '') && u.search === '' && u.hash === ''
  } catch {
    return false
  }
}

// The bridge takes user and assistant turns and wants the last one to be the user's. Notes go in front of the first turn.
export function toBridgeMessages(messages: Msg[]): { role: 'user' | 'assistant'; content: string }[] {
  const notes = [CHAT_ONLY_NOTICE, ...messages.filter((m) => m.role === 'system').map((m) => m.content)].join('\n\n')
  const turns = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const), content: m.content }))
  while (turns.length > 1 && (turns.length > MAX_MESSAGES - 1 || turns.reduce((n, t) => n + t.content.length, notes.length) > MAX_CHARS)) turns.shift()
  if (turns[0]?.role === 'assistant') turns.shift()
  if (turns.length === 0) throw new BridgeError('client', 'there is no message to send')
  turns[0] = { ...turns[0], content: `${notes}\n\n${turns[0].content}` }
  return turns
}

const FAILURES: Record<string, [InferenceError['kind'], string]> = {
  not_logged_in: ['auth', 'Claude is not signed in on this computer. Run `claude` in a terminal and sign in, then try again.'],
  not_installed: ['client', 'The `claude` program is not installed on this computer.'],
  timeout: ['network', 'Claude took too long to answer.'],
  unsafe: ['server', 'The bridge refused the reply because Claude had tools switched on.'],
}

function statusError(status: number): BridgeError {
  if (status === 401) return new BridgeError('auth', 'The bridge did not accept the token. Restart the AI bridge, or run it with --rotate.', status)
  if (status === 429) return new BridgeError('rate-limit', 'The bridge is busy or at its hourly limit. Try again in a moment.', status)
  if (status === 403) return new BridgeError('client', 'The bridge refused this request (host or origin).', status)
  return new BridgeError(status >= 500 ? 'server' : 'client', `The bridge answered ${status}.`, status)
}

export interface BridgeChatOpts {
  baseUrl: string; token: string; model: string; messages: Msg[]
  // Flisk Code's own address, http://127.0.0.1:<port>. The bridge must be started with --allow-origin <this> (inference ADR 0003).
  origin: string
  timeoutMs?: number; fetch?: typeof fetch
}

export async function bridgeChat(o: BridgeChatOpts): Promise<Reply> {
  if (!isBridgeUrl(o.origin)) throw new BridgeError('client', 'Flisk Code needs its own http://127.0.0.1:<port> address to call the bridge.')
  if (!isBridgeUrl(o.baseUrl)) throw new BridgeError('client', 'The bridge address must be http://127.0.0.1:<port>.')
  if (!(BRIDGE_MODELS as readonly string[]).includes(o.model)) throw new BridgeError('client', 'Choose sonnet, opus or haiku.')
  const f = o.fetch ?? fetch
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? BRIDGE_TIMEOUT_MS)
  try {
    let res: Response
    try {
      res = await f(`${new URL(o.baseUrl).origin}/v1/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${o.token}`, origin: o.origin },
        body: JSON.stringify({ login: 'claude', model: o.model, messages: toBridgeMessages(o.messages) }),
        redirect: 'error',
        signal: ctl.signal,
      })
    } catch (e) {
      if (e instanceof BridgeError) throw e
      throw new BridgeError('network', ctl.signal.aborted ? 'Claude took too long to answer.' : 'The AI bridge is not running on this computer. Start bridge/ai-bridge.mjs and keep it open.')
    }
    if (!res.ok) throw statusError(res.status)
    let body: string
    try {
      body = await res.text()
    } catch {
      throw new BridgeError('network', ctl.signal.aborted ? 'Claude took too long to answer.' : 'The bridge connection broke before the reply finished.')
    }
    let text = ''
    let done = false
    for (const line of body.split('\n')) {
      if (!line.trim()) continue
      let ev: { t?: unknown; text?: unknown; error?: unknown }
      try { ev = JSON.parse(line) } catch { throw new BridgeError('protocol', 'The bridge reply was not understood.') }
      if (ev.t === 'delta' && typeof ev.text === 'string') text += ev.text
      else if (ev.t === 'done') done = true
      else if (ev.t === 'error') {
        const [kind, hint] = FAILURES[String(ev.error)] ?? ['server', 'Claude failed to answer on this computer.']
        throw new BridgeError(kind, hint)
      }
    }
    if (!done) throw new BridgeError('protocol', 'The bridge reply ended early.')
    return { text, toolCalls: [], model: o.model }
  } finally {
    clearTimeout(timer)
  }
}
