// Agent loop skeleton (ADR-103, ADR-104, ADR-115). Pure: the chat function, the tool
// executor and the approval prompt are injected, so the loop does no IO of its own.
// Every tool call goes through decideCall (modes.ts). Deny becomes an error tool result;
// card waits for approve(); only auto or an approved card reaches the executor.
import { decideCall, afterResult, schemasFor, CLEAN, TOOLS, type TaintState, type ToolDef } from './modes'
import type { Mode } from './gate'
import type { Msg, Reply, ToolCall, ToolSpec } from './provider'

export type ChatFn = (req: { messages: Msg[]; tools: ToolSpec[] }) => Promise<Reply>
export type Executor = (call: ToolCall) => Promise<string>
export type Approve = (call: ToolCall) => Promise<boolean>

export interface AgentOpts {
  chat: ChatFn
  mode: Mode
  execute: Executor
  approve?: Approve // without it, every card call is treated as declined
  messages: Msg[]
  maxSteps: number
  tools?: readonly ToolDef[]
  // True when the call's path is a secret path. The caller resolves the path (ADR-103 rule 3), as Session does.
  denyPath?: (call: ToolCall) => boolean
  // Estimated tokens (chars/4) sent to the model per request. Default DEFAULT_TOKEN_BUDGET.
  tokenBudget?: number
}

// flisk-inference refuses request bodies over 64 KB (HTTP 413). 12k estimated tokens is about 48 KB of text,
// which leaves room for JSON escaping and the tool specs.
export const DEFAULT_TOKEN_BUDGET = 12_000
export const OMITTED_NOTE = '[earlier tool output omitted]'

export const estimateTokens = (m: Msg & { tool_calls?: unknown }): number =>
  Math.ceil((m.content.length + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0)) / 4)

// Fits messages into an estimated token budget for one request. Leading system messages and the
// first user message are always kept, and so is the last unit. A unit is one message, or an
// assistant turn with its tool results, so a tool_call is never split from its result. Oldest
// tool units are dropped first, then other oldest units. One OMITTED_NOTE marks the gap.
export function fitToBudget(messages: Msg[], budget: number): Msg[] {
  const total = (ms: Msg[]) => ms.reduce((n, m) => n + estimateTokens(m), 0)
  if (total(messages) <= budget) return [...messages]

  let head = 0
  while (head < messages.length && messages[head].role === 'system') head++
  const firstUser = messages.findIndex((m, i) => i >= head && m.role === 'user')
  const keepHead = firstUser === -1 ? head : firstUser + 1
  const headMsgs = messages.slice(0, keepHead)

  // Group the rest into units: an assistant turn with the tool messages that answer it, or one message.
  const units: { msgs: Msg[]; isTool: boolean }[] = []
  for (let i = keepHead; i < messages.length; i++) {
    const m = messages[i] as Msg & { tool_calls?: { id: string }[] }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      const ids = new Set(m.tool_calls.map((c) => c.id))
      const msgs: Msg[] = [m]
      while (i + 1 < messages.length && messages[i + 1].role === 'tool' && ids.has(messages[i + 1].tool_call_id ?? '')) {
        msgs.push(messages[++i])
      }
      units.push({ msgs, isTool: true })
    } else {
      units.push({ msgs: [m], isTool: m.role === 'tool' })
    }
  }

  const last = units.length - 1
  // Drop order: oldest tool units, then the other oldest units. The last unit is never dropped.
  const order = [...units.keys()].filter((i) => i !== last && units[i].isTool)
    .concat([...units.keys()].filter((i) => i !== last && !units[i].isTool))
  const dropped = new Set<number>()
  const kept = () => [...headMsgs, ...units.filter((_, i) => !dropped.has(i)).flatMap((u) => u.msgs)]
  for (const i of order) {
    if (total(kept()) <= budget) break
    dropped.add(i)
  }
  const out: Msg[] = [...headMsgs]
  let noted = false
  units.forEach((u, i) => {
    if (!dropped.has(i)) return void out.push(...u.msgs)
    if (!noted) out.push({ role: 'user', content: OMITTED_NOTE })
    noted = true
  })
  return total(out) <= budget ? out : shrinkLastToolOutputs(out, new Set(units[last].msgs), budget)
}

// The last unit alone is over budget (one huge tool result). Cut its tool output to fit the room left after
// everything else. The assistant tool_call and the tool_call_id stay, so the wire format is still valid.
function shrinkLastToolOutputs(out: Msg[], tail: Set<Msg>, budget: number): Msg[] {
  const isTailTool = (m: Msg) => tail.has(m) && m.role === 'tool'
  const tools = out.filter(isTailTool)
  const otherTokens = out.reduce((n, m) => n + (isTailTool(m) ? 0 : estimateTokens(m)), 0)
  const room = Math.max(0, budget - otherTokens)
  // Token estimate of a cut message is ceil(len/4), so each share is kept 4 chars under its exact allowance.
  const perTool = Math.max(0, Math.floor((room * 4) / Math.max(1, tools.length)) - 4)
  return out.map((m) => (isTailTool(m) && m.content.length > perTool ? { ...m, content: m.content.slice(0, perTool) } : m))
}

export interface AgentResult {
  text: string
  stopReason: 'done' | 'max_steps'
  steps: number
  messages: Msg[]
  taint: TaintState
}

export async function runAgent(o: AgentOpts): Promise<AgentResult> {
  const tools = o.tools ?? TOOLS
  const specs = schemasFor(o.mode, tools)
  const messages = [...o.messages]
  let taint: TaintState = CLEAN
  let text = ''

  for (let step = 1; step <= o.maxSteps; step++) {
    const reply = await o.chat({ messages: fitToBudget(messages, o.tokenBudget ?? DEFAULT_TOKEN_BUDGET), tools: specs })
    text = reply.text
    const assistant: AssistantMsg = { role: 'assistant', content: reply.text, ...(reply.toolCalls.length ? { tool_calls: reply.toolCalls.map(wireCall) } : {}) }
    messages.push(assistant)
    if (reply.toolCalls.length === 0) return { text, stopReason: 'done', steps: step, messages, taint }

    for (const call of reply.toolCalls) {
      // Deny list first (ADR-103 rules 3 and 5): a denied path never reaches the gate, so it never cards.
      const decision = onDenyList(call, tools, o.denyPath) ? 'deny' : decideCall(call.name, o.mode, taint, tools)
      if (decision === 'deny') {
        messages.push(toolMsg(call, `denied: "${call.name}" is not allowed in ${o.mode} mode`))
        continue
      }
      if (decision === 'card' && !(await approved(o.approve, call))) {
        messages.push(toolMsg(call, `declined: the user did not approve "${call.name}" (or the approval expired)`))
        continue
      }
      let content: string
      try {
        content = await o.execute(call)
      } catch (e) {
        content = `error: ${e instanceof Error ? e.message : String(e)}`
      }
      taint = afterResult(taint, call.name)
      messages.push(toolMsg(call, content))
    }
  }
  return { text, stopReason: 'max_steps', steps: o.maxSteps, messages, taint }
}

// A throwing or rejecting approve (e.g. ApprovalExpired) counts as a decline, not an abort.
async function approved(approve: Approve | undefined, call: ToolCall): Promise<boolean> {
  if (!approve) return false
  try {
    return await approve(call)
  } catch {
    return false
  }
}

// True when the call's path arg is denied. Reads are checked too; .git is denied for write and shell calls only.
// The injected hook carries the secret-path rule, because resolving the path needs the project root.
function onDenyList(call: ToolCall, tools: readonly ToolDef[], denyPath?: (c: ToolCall) => boolean): boolean {
  const raw = typeof call.args === 'object' && call.args !== null ? (call.args as { path?: unknown }).path : undefined
  if (typeof raw !== 'string') return false
  if (denyPath?.(call)) return true
  const def = tools.find((t) => t.name === call.name)
  if (def === undefined || def.cls === 'read') return false
  return raw.split(/[\\/]/).some((seg) => seg.toLowerCase() === '.git')
}

// OpenAI wire shape for an assistant turn's tool calls. Every later role 'tool' message
// refers to one of these ids, so the endpoint requires them to be present (else HTTP 400).
type WireCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
type AssistantMsg = Msg & { tool_calls?: WireCall[] }

function wireCall(call: ToolCall): WireCall {
  return { id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }
}

function toolMsg(call: ToolCall, content: string): Msg {
  return { role: 'tool', content, tool_call_id: call.id }
}
