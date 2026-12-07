// Executor (session.ts port): dispatches one emitted call by name through the registry. The gate is decideCall
// from modes.ts, read against the live taint on every call. A 'card' decision is approved by
// Session.run before this executor is reached, so it runs here. Every failure becomes a result, never a throw.
import { randomUUID } from 'node:crypto'
import { isConnector } from '../connectors'
import { decideCall, TOOLS, type TaintState, type ToolDef } from '../modes'
import { PathError } from '../paths'
import { redact } from '../redact'
import type { Executor, ToolCall, ToolOutcome } from '../session'
import { ToolError } from './read-file'
import { lookup, type ToolArgs, type ToolEnv } from './registry'

export interface ExecutorState {
  readonly taint: TaintState
}

export interface ExecutorOptions {
  readonly env: ToolEnv
  // Read on every call so the gate sees the session's current taint.
  readonly state: () => ExecutorState
  readonly taskId?: string
  readonly tools?: readonly ToolDef[]
  // Optional output hook (backlog 7), applied to every outcome.output. Absent: behaviour is unchanged.
  readonly truncate?: (output: string) => string
  // Exact secret values to mask in every outcome (the stored paste key, ADR-114 point 7). Read on every call,
  // so a key saved after the executor was built is masked too.
  readonly knownKeys?: () => readonly string[]
}

const fail = (error: string): ToolOutcome => ({ output: JSON.stringify({ ok: false, error }) })

function argsOf(raw: unknown): ToolArgs {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as ToolArgs) : {}
}

// One redaction path for every tool (ADR-117): applied to the whole serialized outcome, so success and error JSON
// are both masked whichever adapter produced them. Token shapes hold no quotes or backslashes, so the JSON stays valid.
// If redaction throws (an unsafe known key), fail closed: the unredacted output is never returned.
const scrub = (o: ToolOutcome, keys: readonly string[]): ToolOutcome => {
  try {
    return { ...o, output: redact(o.output, keys) }
  } catch {
    return { output: JSON.stringify({ ok: false, error: 'redaction failed' }), ...(o.outsideRoot === true ? { outsideRoot: true } : {}) }
  }
}

// Empty strings are dropped: redact rejects an empty known key, and an empty stored key means no key.
const liveKeys = (opts: ExecutorOptions): readonly string[] => (opts.knownKeys?.() ?? []).filter((k) => k.length > 0)

function dispatch(opts: ExecutorOptions): Executor {
  const tools = opts.tools ?? TOOLS
  const taskId = opts.taskId ?? 'task'

  const run = async (call: ToolCall): Promise<ToolOutcome> => {
    const s = opts.state()
    const decision = decideCall(call.name, s.taint, tools)
    if (decision === 'deny') return fail(`denied by gate: ${call.name}`)

    const entry = lookup(call.name)
    if (!entry) return fail(`no executor is registered for tool: ${call.name}`)

    // Journal key: one key per emitted call, so undo can address it (ADR-118).
    // Models reuse call ids (text-mode ones restart in every reply), so each run gets its own suffix.
    const key = `${taskId}:${call.id}:${randomUUID()}`
    const webTool = call.name === 'web_fetch' || isConnector(call.name)
    try {
      const r = await entry.run(argsOf(call.args), opts.env, key)
      return r.outsideRoot === true ? { output: r.output, outsideRoot: true } : { output: r.output }
    } catch (e) {
      // A connector's own errors carry a status and fixed words (its adapter).
      const msg = e instanceof ToolError || e instanceof PathError || (isConnector(call.name) && typeof (e as { status?: unknown }).status === 'number') ? (e as Error).message : 'tool failed'
      return webTool ? { output: JSON.stringify({ ok: false, error: msg }), outsideRoot: true } : fail(msg)
    }
  }

  return async (call: ToolCall): Promise<ToolOutcome> => scrub(await run(call), liveKeys(opts))
}

export function createExecutor(opts: ExecutorOptions): Executor {
  const run = dispatch(opts)
  const hook = opts.truncate
  if (hook === undefined) return run
  return async (call: ToolCall): Promise<ToolOutcome> => {
    const out = await run(call)
    return { ...out, output: hook(out.output) }
  }
}
