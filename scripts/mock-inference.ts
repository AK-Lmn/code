// Scripted OpenAI-compatible mock of flisk-inference, for exercising the agent loop without a model.
// Run: bun scripts/mock-inference.ts [port]   (port defaults to MOCK_INFERENCE_PORT or 0 = random)
//
// Script (keyed off the FIRST user message; each tool result advances one step):
//   1. list_dir "."            -> first file found in the listing
//   2. read_file <that file>   -> skipped when the listing has no file
//   3. write_file NOTES.md     -> short summary of what the earlier steps saw
//   4. final assistant text summarizing the run
// Stateless: the step is derived from how many tool results follow the first user message. Any later user
// message gets one plain reply, so a second turn does not restart the script.

export interface MockInference {
  url: string
  port: number
  stop: () => void
}

type Msg = { role: string; content?: unknown; tool_calls?: unknown[] }
type Call = { name: string; args: Record<string, string> }

const MODEL = 'mock-inference'

// Pull the first regular file out of a list_dir tool result. Accepts the {entries:[{name,type}]} shape
// the core tools return, and tolerates plain string entries (a trailing "/" marks a directory).
export function firstFile(toolContent: unknown): string | null {
  let parsed: any = toolContent
  if (typeof toolContent === 'string') {
    try { parsed = JSON.parse(toolContent) } catch { return null }
  }
  const entries: unknown[] = Array.isArray(parsed?.entries) ? parsed.entries : []
  for (const e of entries) {
    if (typeof e === 'string') {
      if (e && !e.endsWith('/')) return e
      continue
    }
    const entry = e as { name?: unknown; type?: unknown }
    if (typeof entry?.name === 'string' && entry.type === 'file') return entry.name
  }
  return null
}

// Which scripted call comes next, given the tool results seen so far (oldest first).
export function nextCall(toolResults: string[]): Call | null {
  const file = toolResults.length >= 1 ? firstFile(toolResults[0]) : null
  const plan: Call[] = [{ name: 'list_dir', args: { path: '.' } }]
  if (file) plan.push({ name: 'read_file', args: { path: file } })
  plan.push({
    name: 'write_file',
    args: {
      path: 'NOTES.md',
      content: [
        '# Mock agent notes',
        '',
        `- Listed the project root${file ? `, then read \`${file}\`` : ' (no regular files found)'}.`,
        `- Tool results seen: ${toolResults.length}.`,
        '',
      ].join('\n'),
    },
  })
  return toolResults.length < plan.length ? plan[toolResults.length]! : null
}

export function finalText(toolResults: string[]): string {
  const file = toolResults.length >= 1 ? firstFile(toolResults[0]) : null
  return [
    'Mock agent run complete.',
    '- Listed the project root with list_dir ".".',
    file ? `- Read \`${file}\` with read_file.` : '- No regular files found, so nothing was read.',
    '- Wrote a short summary to NOTES.md with write_file.',
  ].join('\n')
}

// Turn the message history into either a tool call or a final text reply.
export function scriptTurn(messages: Msg[]): { text: string; calls: Call[] } {
  if (messages.filter((m) => m.role === 'user').length > 1) return { text: 'Mock reply: noted.', calls: [] }
  const firstUser = messages.findIndex((m) => m.role === 'user')
  const toolResults = messages
    .slice(firstUser + 1)
    .filter((m) => m.role === 'tool')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')))
  const call = nextCall(toolResults)
  if (call) return { text: '', calls: [call] }
  return { text: finalText(toolResults), calls: [] }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function completion(model: string, text: string, calls: Call[]) {
  const id = `chatcmpl-mock-${crypto.randomUUID()}`
  const toolCalls = calls.map((c) => ({
    id: `call_${crypto.randomUUID().slice(0, 8)}`,
    type: 'function',
    function: { name: c.name, arguments: JSON.stringify(c.args) },
  }))
  return {
    id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: toolCalls.length ? null : text, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      finish_reason: toolCalls.length ? 'tool_calls' : 'stop',
    }],
    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
  }
}

// SSE stream with the same content as the non-streaming reply, split into small deltas.
function sse(model: string, text: string, calls: Call[]): Response {
  const id = `chatcmpl-mock-${crypto.randomUUID()}`
  const created = Math.floor(Date.now() / 1000)
  const frame = (delta: object, finish: string | null = null) =>
    `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const parts: string[] = [frame({ role: 'assistant', content: '' })]
  if (calls.length) {
    calls.forEach((c, index) => {
      parts.push(frame({
        tool_calls: [{ index, id: `call_${crypto.randomUUID().slice(0, 8)}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }],
      }))
    })
    parts.push(frame({}, 'tool_calls'))
  } else {
    for (let i = 0; i < text.length; i += 32) parts.push(frame({ content: text.slice(i, i + 32) }))
    parts.push(frame({}, 'stop'))
  }
  parts.push('data: [DONE]\n\n')
  const enc = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(enc.encode(p))
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } })
}

export function startMockInference(port = 0): MockInference {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      const { pathname } = new URL(req.url)
      if (req.method === 'GET' && pathname === '/v1/models') {
        return json({ object: 'list', data: [{ id: MODEL, object: 'model', created: 0, owned_by: 'mock' }] })
      }
      if (req.method === 'POST' && pathname === '/v1/chat/completions') {
        let body: any
        try { body = await req.json() } catch { return json({ error: 'invalid JSON' }, 400) }
        if (!Array.isArray(body?.messages)) return json({ error: 'messages required' }, 400)
        const model = typeof body.model === 'string' ? body.model : MODEL
        const { text, calls } = scriptTurn(body.messages as Msg[])
        return body.stream === true ? sse(model, text, calls) : json(completion(model, text, calls))
      }
      return json({ error: 'not found' }, 404)
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    port: server.port ?? port,
    stop: () => { server.stop(true) },
  }
}

// bin/smoke.ts loads the mock through start(port) -> { url, stop }.
export const start = startMockInference

if (import.meta.main) {
  const port = Number(process.argv[2] ?? process.env.MOCK_INFERENCE_PORT ?? 0)
  const m = startMockInference(Number.isFinite(port) ? port : 0)
  console.log(`mock inference on ${m.url}/v1  (model: ${MODEL})`)
}
