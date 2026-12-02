// Text-protocol tool calls for models without native function calling: <tool>{"name":..,"arguments":{..}}</tool>.
import type { Msg, Reply, ToolCall, ToolSpec } from './provider'

export const MAX_TEXT_CALLS = 4

export function toolPrompt(tools: ToolSpec[]): string {
  const list = tools.map((t) => `- ${t.name}: ${t.description}\n  params: ${JSON.stringify(t.parameters)}`).join('\n')
  return [
    'To use a tool, reply with a line like:',
    '<tool>{"name":"TOOL_NAME","arguments":{...}}</tool>',
    'One call per block. After the call(s), stop and wait for the result.',
    'Available tools:',
    list,
  ].join('\n')
}

const BLOCK = /(?:```[a-z]*\s*)?<tool>([\s\S]*?)<\/tool>(?:\s*```)?/g

export function parseTextToolCalls(content: string): { text: string; calls: ToolCall[] } {
  const calls: ToolCall[] = []
  try {
    const text = String(content ?? '').replace(BLOCK, (whole, body: string) => {
      if (calls.length >= MAX_TEXT_CALLS) return whole
      try {
        const j = JSON.parse(body.trim())
        if (!j || typeof j !== 'object' || typeof j.name !== 'string' || !j.name) return whole
        const args = j.arguments ?? {}
        calls.push({ id: `tt_${calls.length + 1}`, name: j.name, args })
        return ''
      } catch { return whole }
    })
    return { text: text.trim(), calls }
  } catch {
    return { text: String(content ?? ''), calls: [] }
  }
}

type Wire = Msg & { tool_calls?: { id: string; function?: { name?: string } }[] }
const isText = (id?: string) => !!id?.startsWith('tt_')

// Text-mode history: results of text calls (tt_ ids) become user messages, and their assistant turn
// carries the <tool> blocks as text. Native calls stay native, so the order stays valid.
export function textHistory(messages: Msg[]): Msg[] {
  const names = new Map<string, string>()
  return messages.map((m) => {
    const w = m as Wire
    if (m.role === 'assistant' && w.tool_calls?.some((c) => isText(c.id))) {
      const blocks = w.tool_calls.filter((c) => isText(c.id)).map((c) => {
        names.set(c.id, c.function?.name ?? 'tool')
        return `<tool>${JSON.stringify({ name: c.function?.name, arguments: JSON.parse((c.function as any)?.arguments || '{}') })}</tool>`
      })
      const { tool_calls: _drop, ...rest } = w
      return { ...rest, content: [m.content, ...blocks].filter(Boolean).join('\n') }
    }
    if (m.role === 'tool' && (isText(m.tool_call_id) || names.has(m.tool_call_id ?? ''))) {
      return { role: 'user', content: `Tool result for ${names.get(m.tool_call_id ?? '') ?? 'tool'}: ${m.content}` }
    }
    return m
  })
}

type Chat = (req: { messages: Msg[]; tools: ToolSpec[] }) => Promise<Reply>

// Fallback for models that ignore native tools: also send the text protocol, parse <tool> blocks
// from the reply. Native tool_calls win when present. The loop still gates every ToolCall.
export function withTextTools(inner: Chat): Chat {
  return async ({ messages, tools }) => {
    if (!tools.length) return inner({ messages, tools })
    const r = await inner({ messages: [{ role: 'system', content: toolPrompt(tools) }, ...textHistory(messages)], tools })
    if (r.toolCalls.length) return r
    const p = parseTextToolCalls(r.text)
    return p.calls.length ? { ...r, text: p.text, toolCalls: p.calls } : r
  }
}
