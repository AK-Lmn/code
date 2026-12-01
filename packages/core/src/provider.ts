// OpenAI-compatible chat client for flisk-inference (/v1/chat/completions, no streaming, <=1024 tokens).
export interface Msg { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_call_id?: string }
export interface ToolSpec { name: string; description: string; parameters: object }
export interface ToolCall { id: string; name: string; args: unknown }
export interface Reply { text: string; toolCalls: ToolCall[]; model: string }

export const MAX_TOKENS_CAP = 1024

export async function chat(
  o: { baseUrl: string; key: string; model: string; messages: Msg[]; tools?: ToolSpec[]; maxTokens?: number; fetch?: typeof fetch },
): Promise<Reply> {
  const f = o.fetch ?? fetch
  const body = {
    model: o.model,
    messages: o.messages,
    max_tokens: Math.min(o.maxTokens ?? 512, MAX_TOKENS_CAP),
    ...(o.tools?.length ? { tools: o.tools.map((t) => ({ type: 'function', function: t })) } : {}),
  }
  const res = await f(`${o.baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${o.key}` },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`inference ${res.status}`) // never include the body: it may echo the key
  const j = (await res.json()) as any
  const m = j.choices?.[0]?.message ?? {}
  const toolCalls: ToolCall[] = (m.tool_calls ?? []).map((c: any) => {
    let args: unknown = {}
    try { args = JSON.parse(c.function?.arguments ?? '{}') } catch { args = {} }
    return { id: String(c.id ?? ''), name: String(c.function?.name ?? ''), args }
  })
  return { text: typeof m.content === 'string' ? m.content : '', toolCalls, model: String(j.model ?? o.model) }
}
