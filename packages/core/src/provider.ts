// OpenAI-compatible chat client for flisk-inference (/v1/chat/completions).
// Retries 429, 503, 5xx and network errors with jittered exponential backoff, honoring Retry-After (capped).
// Auth and other 4xx fail at once. chat() bounds the whole request; chatStream() bounds the headers and each
// read gap, so a long streamed reply is not cut off at the total timeout.
// OpenAI vision content: text and image parts in one user message (ADR-141). A string is the same as one text part.
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
// One pasted image on its way to the provider: base64 without the data: prefix, plus its media type.
export interface ImagePart { name: string; mediaType: string; base64: string }

export interface Msg { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | ContentPart[]; tool_call_id?: string }

/** The words of a message, whichever shape its content has. Image parts carry no text. */
export const textOf = (c: Msg['content']): string => (typeof c === 'string' ? c : c.filter((p) => p.type === 'text').map((p) => p.text).join('\n'))

/** The character cost of a message for the token estimate: image parts are pixels, not text, so each counts as one. */
export const textChars = (m: Msg): number => textOf(m.content).length
export interface ToolSpec { name: string; description: string; parameters: object }
export interface ToolCall { id: string; name: string; args: unknown }
export interface Reply { text: string; toolCalls: ToolCall[]; model: string; cut?: boolean }

export const MAX_TOKENS_CAP = 8192
export const DEFAULT_MAX_TOKENS = 1024
export const DEFAULT_TIMEOUT_MS = 60_000
export const DEFAULT_ATTEMPTS = 3
export const MAX_RETRY_AFTER_MS = 30_000
const BACKOFF_MS = 250

export type InferenceErrorKind = 'auth' | 'rate-limit' | 'server' | 'network' | 'client' | 'protocol'

// Messages never include the key or the response body (a body may echo the key).
export class InferenceError extends Error {
  kind: InferenceErrorKind
  status?: number
  constructor(kind: InferenceErrorKind, message: string, status?: number) {
    super(message)
    this.name = 'InferenceError'
    this.kind = kind
    this.status = status
  }
}

export interface ChatOpts {
  baseUrl: string; key: string; model: string; messages: Msg[]; tools?: ToolSpec[]
  maxTokens?: number; timeoutMs?: number; attempts?: number
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  random?: () => number
}

const RETRYABLE = new Set<InferenceErrorKind>(['network', 'rate-limit', 'server'])
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function statusError(status: number): InferenceError {
  const msg = `inference ${status}`
  if (status === 401 || status === 403) return new InferenceError('auth', msg, status)
  if (status === 429) return new InferenceError('rate-limit', msg, status)
  if (status >= 500) return new InferenceError('server', msg, status)
  return new InferenceError('client', msg, status)
}

/** Retry-After as milliseconds: delta-seconds or an HTTP date. Undefined when absent or past. Capped. */
export function retryAfterMs(v: string | null, now = Date.now()): number | undefined {
  if (v === null || v.trim() === '') return undefined
  const secs = Number(v)
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(v) - now
  if (!Number.isFinite(ms) || ms < 0) return undefined
  return Math.min(ms, MAX_RETRY_AFTER_MS)
}

function payload(o: ChatOpts, extra: Record<string, unknown> = {}) {
  return {
    model: o.model,
    messages: o.messages,
    max_tokens: Math.max(1, Math.min(o.maxTokens ?? DEFAULT_MAX_TOKENS, MAX_TOKENS_CAP)),
    ...(o.tools?.length ? { tools: o.tools.map((t) => ({ type: 'function', function: t })) } : {}),
    ...extra,
  }
}

interface Sent {
  res: Response
  /** Clears the timer that bounds the request. Call it once the body is fully read. */
  disarm: () => void
  /** True when the timer fired (the request was aborted by timeout). */
  timedOut: () => boolean
  ctl: AbortController
}

// One POST with retry. Resolves with an ok response (its timer still running) or throws a typed InferenceError.
async function send(o: ChatOpts, body: unknown): Promise<Sent> {
  const f = o.fetch ?? fetch
  const attempts = Math.max(1, o.attempts ?? DEFAULT_ATTEMPTS)
  const sleep = o.sleep ?? defaultSleep
  const random = o.random ?? Math.random
  for (let n = 1; ; n++) {
    let err: InferenceError
    let retryAfter: number | undefined
    const ctl = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; ctl.abort() }, o.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const sent = { ctl, disarm: () => clearTimeout(timer), timedOut: () => timedOut }
    try {
      const res = await f(`${o.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${o.key}` },
        body: JSON.stringify(body),
        redirect: 'error', // a redirect could resend the bearer key to another host
        signal: ctl.signal,
      })
      if (res.ok) return { ...sent, res }
      clearTimeout(timer)
      err = statusError(res.status)
      retryAfter = retryAfterMs(res.headers.get('retry-after'))
    } catch {
      clearTimeout(timer)
      err = new InferenceError('network', timedOut ? 'inference request timed out' : 'inference network error')
    }
    if (n >= attempts || !RETRYABLE.has(err.kind)) throw err
    const backoff = BACKOFF_MS * 2 ** (n - 1) * (0.5 + random() / 2)
    await sleep(retryAfter === undefined ? backoff : Math.max(backoff, retryAfter))
  }
}

export async function chat(o: ChatOpts): Promise<Reply> {
  const sent = await send(o, payload(o))
  let j: any
  try {
    j = await sent.res.json()
  } catch {
    if (sent.timedOut()) throw new InferenceError('network', 'inference request timed out')
    throw new InferenceError('protocol', 'inference reply not JSON')
  } finally {
    sent.disarm()
  }
  const choice = j.choices?.[0] ?? {}
  const m = choice.message ?? {}
  const toolCalls: ToolCall[] = (m.tool_calls ?? []).map((c: any) => {
    let args: unknown = {}
    try { args = JSON.parse(c.function?.arguments ?? '{}') } catch { args = {} }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new InferenceError('protocol', 'inference tool args not an object')
    return { id: String(c.id ?? ''), name: String(c.function?.name ?? ''), args }
  })
  // A truncated reply may hold a half-written tool call: reject it, never run it (ADR-107).
  if (choice.finish_reason === 'length' && toolCalls.length > 0) throw Object.assign(new InferenceError('protocol', 'inference reply truncated; tool calls rejected'), { truncated: true })
  return { text: typeof m.content === 'string' ? m.content : '', toolCalls, model: typeof j.model === 'string' ? j.model : '', ...(choice.finish_reason === 'length' ? { cut: true } : {}) }
}

// Streams text deltas from server-sent events. Tool calls are not streamed; use chat() when tools are needed.
// The timeout bounds the wait for headers and each gap between reads (an idle timeout), not the whole stream.
export async function* chatStream(o: ChatOpts): AsyncGenerator<string> {
  const sent = await send(o, payload(o, { stream: true }))
  sent.disarm()
  if (!sent.res.body) throw new InferenceError('protocol', 'inference stream has no body')
  const reader = sent.res.body.pipeThrough(new TextDecoderStream()).getReader()
  const idleMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS
  // Rejects on abort, so a stalled read ends even when the body stream ignores the abort signal.
  const aborted = new Promise<never>((_, rej) => sent.ctl.signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true }))
  aborted.catch(() => undefined)
  let buf = ''
  let stalled = false
  for (;;) {
    let chunk: { value?: string; done: boolean }
    const idle = setTimeout(() => { stalled = true; sent.ctl.abort() }, idleMs)
    try {
      chunk = await Promise.race([reader.read(), aborted])
    } catch {
      throw new InferenceError('network', stalled ? 'inference stream timed out' : 'inference stream interrupted')
    } finally {
      clearTimeout(idle)
    }
    buf += chunk.done ? '\n' : chunk.value
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') return
      let d: unknown
      try { d = JSON.parse(data)?.choices?.[0]?.delta?.content } catch { throw new InferenceError('protocol', 'inference stream event not JSON') }
      if (typeof d === 'string' && d) yield d
    }
    if (chunk.done) return
  }
}
