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
      const decision = decideCall(call.name, o.mode, taint, tools)
      if (decision === 'deny') {
        messages.push(toolMsg(call, `denied: "${call.name}" is not allowed in ${o.mode} mode`))
        continue
      }
      if (decision === 'card' && !(await (o.approve?.(call) ?? Promise.resolve(false)))) {
        messages.push(toolMsg(call, `declined: the user did not approve "${call.name}"`))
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
