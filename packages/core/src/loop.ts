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
    const reply = await o.chat({ messages, tools: specs })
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
