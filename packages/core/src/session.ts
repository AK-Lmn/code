// Task session orchestrator: messages, task-scoped taint (ADR-115), per-task token
// ceiling (ADR-107 / policy.ts) and a promise-based approval queue (ADR-105 shape).
// Tool execution and model calls are injected ports, so this module has no IO imports.
import { randomUUID } from 'node:crypto'
import type { Mode } from './gate'
import { CLEAN, afterResult, clearTaint, decideCall, TOOLS, type TaintState, type ToolDef } from './modes'
import { charge, newBudget, remaining, type Budget } from './policy'

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly args: Readonly<Record<string, unknown>>
}

export interface ToolOutcome {
  readonly output: string
  // True when the result came from outside the project root (taints even clean-result tools).
  readonly outsideRoot?: boolean
}

// Port: the caller supplies the tool implementation. This module never touches the filesystem.
export type Executor = (call: ToolCall) => Promise<ToolOutcome>

export interface Message {
  readonly role: 'user' | 'assistant' | 'tool'
  readonly content: string
}

export interface PendingApproval {
  readonly id: string
  readonly call: ToolCall
  readonly expiresAt: number
}

export type RunResult =
  | { readonly status: 'ran'; readonly output: string }
  | { readonly status: 'denied'; readonly reason: 'gate' | 'user' | 'expired' }

export class ApprovalExpired extends Error {
  constructor(id: string) {
    super(`approval ${id} expired without a decision`)
    this.name = 'ApprovalExpired'
  }
}

export class TokenCeilingExhausted extends Error {
  constructor() {
    super('task token ceiling exhausted; model call refused')
    this.name = 'TokenCeilingExhausted'
  }
}

export interface SessionOptions {
  readonly id: string
  readonly mode: Mode
  readonly tokenCeiling: number
  readonly executor: Executor
  readonly tools?: readonly ToolDef[]
  // Approval expiry. Default 10 minutes (ADR-105).
  readonly approvalTtlMs?: number
}

interface Entry {
  readonly view: PendingApproval
  readonly timer: ReturnType<typeof setTimeout>
  readonly resolve: (approved: boolean) => void
  readonly reject: (err: Error) => void
}

const DEFAULT_TTL_MS = 10 * 60 * 1000

export class Session {
  readonly id: string
  private _mode: Mode
  private readonly _messages: Message[] = []
  private taint: TaintState = CLEAN
  private budget: Budget
  private readonly queue = new Map<string, Entry>()
  private readonly executor: Executor
  private readonly tools: readonly ToolDef[]
  private readonly ttl: number

  constructor(opts: SessionOptions) {
    this.id = opts.id
    this._mode = opts.mode
    this.budget = newBudget(opts.tokenCeiling)
    this.executor = opts.executor
    this.tools = opts.tools ?? TOOLS
    this.ttl = opts.approvalTtlMs ?? DEFAULT_TTL_MS
  }

  get mode(): Mode {
    return this._mode
  }

  // Mode is a session value set by the UI; the model has no path to it.
  setMode(mode: Mode): void {
    this._mode = mode
  }

  get messages(): readonly Message[] {
    return this._messages
  }

  append(msg: Message): void {
    this._messages.push(msg)
  }

  get tainted(): boolean {
    return this.taint.tainted
  }

  // T2: only 'ui' clears taint. A 'model' request is a no-op.
  clearTaint(by: 'ui' | 'model'): void {
    this.taint = clearTaint(this.taint, by)
  }

  get remainingTokens(): number {
    return remaining(this.budget)
  }

  // Refuses the call when the ceiling is spent. Usage is clamped to what is left, so the
  // ceiling is never exceeded. Unknown or invalid usage charges the whole remainder (fail closed).
  async modelCall<T>(call: () => Promise<{ value: T; tokens: number }>): Promise<T> {
    if (remaining(this.budget) <= 0) throw new TokenCeilingExhausted()
    const { value, tokens } = await call()
    const left = remaining(this.budget)
    const take = Number.isFinite(tokens) && tokens >= 0 ? Math.min(Math.floor(tokens), left) : left
    const next = charge(this.budget, take)
    if (next.ok) this.budget = next.value
    return value
  }

  // Records a pending approval and returns a promise for the decision. Resolves true on
  // approve, false on deny; rejects with ApprovalExpired when the TTL passes first.
  request(call: ToolCall): Promise<boolean> {
    const id = randomUUID()
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.queue.delete(id)
        reject(new ApprovalExpired(id))
      }, this.ttl)
      const view: PendingApproval = { id, call, expiresAt: Date.now() + this.ttl }
      this.queue.set(id, { view, timer, resolve, reject })
    })
  }

  // Settles one pending approval. Single use: an unknown or already settled id returns false.
  resolve(id: string, approved: boolean): boolean {
    const entry = this.queue.get(id)
    if (!entry) return false
    clearTimeout(entry.timer)
    this.queue.delete(id)
    entry.resolve(approved)
    return true
  }

  pending(): readonly PendingApproval[] {
    return [...this.queue.values()].map((e) => e.view)
  }

  // Decides via decideCall (gate + taint), asks for approval on 'card', then executes.
  // Taint is updated from the result after every executed call.
  async run(call: ToolCall): Promise<RunResult> {
    const decision = decideCall(call.name, this._mode, this.taint, this.tools)
    if (decision === 'deny') return { status: 'denied', reason: 'gate' }
    if (decision === 'card') {
      let approved: boolean
      try {
        approved = await this.request(call)
      } catch {
        return { status: 'denied', reason: 'expired' }
      }
      if (!approved) return { status: 'denied', reason: 'user' }
    }
    const outcome = await this.executor(call)
    this.taint = afterResult(this.taint, call.name, { outsideRoot: outcome.outsideRoot })
    this.append({ role: 'tool', content: outcome.output })
    return { status: 'ran', output: outcome.output }
  }
}
