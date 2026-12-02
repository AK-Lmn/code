// OpenAI-compatible chat client for flisk-inference (/v1/chat/completions).
// Retries 429, 5xx and network errors with jittered exponential backoff. Auth and other 4xx fail at once.
export interface Msg { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_call_id?: string }
export interface ToolSpec { name: string; description: string; parameters: object }
export interface ToolCall { id: string; name: string; args: unknown }
export interface Reply { text: string; toolCalls: ToolCall[]; model: string }

export const MAX_TOKENS_CAP = 8192
export const DEFAULT_MAX_TOKENS = 4096
export const DEFAULT_TIMEOUT_MS = 60_000
export const DEFAULT_ATTEMPTS = 3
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

function payload(o: ChatOpts, extra: Record<string, unknown> = {}) {
  return {
    model: o.model,
    messages: o.messages,
    max_tokens: Math.max(1, Math.min(o.maxTokens ?? DEFAULT_MAX_TOKENS, MAX_TOKENS_CAP)),
    ...(o.tools?.length ? { tools: o.tools.map((t) => ({ type: 'function', function: t })) } : {}),
    ...extra,
  }
}

// One POST with retry. Resolves with an ok response or throws a typed InferenceError.
async function send(o: ChatOpts, body: unknown): Promise<Response> {
  const f = o.fetch ?? fetch
  const attempts = Math.max(1, o.attempts ?? DEFAULT_ATTEMPTS)
  const sleep = o.sleep ?? defaultSleep
  const random = o.random ?? Math.random
  for (let n = 1; ; n++) {
    let err: InferenceError
    try {
      const res = await f(`${o.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${o.key}` },
        body: JSON.stringify(body),
        redirect: 'error', // a redirect could resend the bearer key to another host
        signal: AbortSignal.timeout(o.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      })
      if (res.ok) return res
      err = statusError(res.status)
    } catch (e) {
      const timedOut = (e as Error)?.name === 'TimeoutError'
      err = new InferenceError('network', timedOut ? 'inference request timed out' : 'inference network error')
    }
    if (n >= attempts || !RETRYABLE.has(err.kind)) throw err
    await sleep(BACKOFF_MS * 2 ** (n - 1) * (0.5 + random() / 2))
  }
}

export async function chat(o: ChatOpts): Promise<Reply> {
  const res = await send(o, payload(o))
  let j: any
  try { j = await res.json() } catch { throw new InferenceError('protocol', 'inference reply not JSON') }
  const choice = j.choices?.[0] ?? {}
  const m = choice.message ?? {}
  const toolCalls: ToolCall[] = (m.tool_calls ?? []).map((c: any) => {
    let args: unknown = {}
    try { args = JSON.parse(c.function?.arguments ?? '{}') } catch { args = {} }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new InferenceError('protocol', 'inference tool args not an object')
    return { id: String(c.id ?? ''), name: String(c.function?.name ?? ''), args }
  })
  // A truncated reply may hold a half-written tool call: reject it, never run it (ADR-107).
  if (choice.finish_reason === 'length' && toolCalls.length > 0) throw new InferenceError('protocol', 'inference reply truncated; tool calls rejected')
  return { text: typeof m.content === 'string' ? m.content : '', toolCalls, model: typeof j.model === 'string' ? j.model : '' }
}

// Streams text deltas from server-sent events. Tool calls are not streamed; use chat() when tools are needed.
export async function* chatStream(o: ChatOpts): AsyncGenerator<string> {
  const res = await send(o, payload(o, { stream: true }))
  if (!res.body) throw new InferenceError('protocol', 'inference stream has no body')
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  for (;;) {
    let chunk: { value?: string; done: boolean }
    try { chunk = await reader.read() } catch { throw new InferenceError('network', 'inference stream interrupted') }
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
