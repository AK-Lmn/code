// Per-task agent runtime: wires session.ts (mode, transcript), the executor (tools/executor.ts), the agent
// loop (loop.ts) and the provider chat into the object routes-agent.ts expects. Approvals are minted on the
// approval origin (approval.ts, the only minter); this module only waits for the decision and reads status.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Mode } from '../../packages/core/src/gate'
import { runAgent, type ChatFn } from '../../packages/core/src/loop'
import { appendDecision } from '../../packages/core/src/journal'
import { loadKey } from '../../packages/core/src/keystore'
import { redact } from '../../packages/core/src/redact'
import type { Msg, ToolCall as ProviderCall } from '../../packages/core/src/provider'
import { TOOLS, CLEAN, type TaintState } from '../../packages/core/src/modes'
import { Session, type Message, type PendingApproval, type ToolCall as SessionCall } from '../../packages/core/src/session'
import { createExecutor } from '../../packages/core/src/tools/executor'
import { listChanges, undoTask } from '../../packages/core/src/undo'
import type { ClaudeTurn } from './claude-agent'
import type { AgentSession } from './routes-agent'

export interface ApprovalPort {
  open(payload: unknown): string
  status(id: string): string
  cancel?(id: string): void
  /** 'on' once the person confirmed Autopilot on the approval origin (ADR-126). */
  autopilot?(): string
}

/** An outside agent that runs the whole turn itself, behind the same approval cards. Returns its answer text. */
export type ExternalTurn = (turn: ClaudeTurn) => Promise<string>

export interface RuntimeOpts {
  chat: ChatFn
  root: string
  dataDir: string
  /** Paste-key file. Defaults to <dataDir>/key, the same default index.ts uses. */
  keyPath?: string
  approvals: ApprovalPort
  approvalTtlMs?: number
  pollMs?: number
  maxSteps?: number
  /** Non-null when the active provider is an outside agent. Read at the start of every turn. */
  external?: () => ExternalTurn | null
}

// The exact object the approval page must hash and echo back. Keys are canonicalised by approval.ts.
export function approvalPayload(taskId: string, call: { name: string; args: unknown }) {
  return { task: taskId, tool: call.name, args: call.args }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Card { call: ProviderCall; expiresAt: number }

export class TaskAgent implements AgentSession {
  readonly id: string
  readonly session: Session
  private history: Msg[] = []
  // User messages accepted but not yet in history. Drained at the start of the next queued run, so a run in
  // flight never overwrites history with a snapshot that predates them.
  private pendingUser: Msg[] = []
  // Files the person put back with Undo that the outside agent has not been told about.
  private readonly undonePaths = new Set<string>()
  private readonly cards = new Map<string, Card>()
  private queue: Promise<void> = Promise.resolve()
  // Task-scoped and sticky (ADR-115 T1/T2): carried across turns, cleared only by a UI action.
  private taint: TaintState = CLEAN
  private readonly claudeSession = { id: randomUUID() as string, started: false }
  // Set while an outside agent runs a turn: it can take minutes, so it can be stopped.
  private stopper: AbortController | null = null
  private readonly exec: ReturnType<typeof createExecutor>
  private readonly knownKeys: () => string[]
  private readonly o: RuntimeOpts

  constructor(o: RuntimeOpts, id: string, mode: Mode) {
    this.o = o
    this.id = id
    // tokenCeiling is 0 because provider.chat returns no usage; the ceiling is not charged yet (see report).
    this.session = new Session({ id, mode, tokenCeiling: 0, executor: async () => ({ output: '' }) })
    // The loop's gate is authoritative; the executor re-checks it and runs only what the loop allowed.
    // The stored paste key is masked by exact value in every tool output (ADR-106, ADR-114 point 7), read per call.
    const keyPath = o.keyPath ?? join(o.dataDir, 'key')
    this.knownKeys = () => {
      const k = loadKey(keyPath)
      return k ? [k] : []
    }
    this.exec = createExecutor({
      env: { root: o.root, dataDir: o.dataDir },
      state: () => ({ taint: this.taint }),
      taskId: id,
      knownKeys: this.knownKeys,
    })
  }

  get messages(): readonly Message[] {
    return this.session.messages
  }

  // Called by routes-agent for user messages. Keeps the loop history and the transcript in step.
  append(msg: Message): void {
    this.session.append(msg)
    this.pendingUser.push({ role: msg.role, content: msg.content })
  }

  // Approval cards still waiting for a decision on the approval origin.
  pending(): readonly PendingApproval[] {
    const out: PendingApproval[] = []
    for (const [id, c] of this.cards) {
      if (this.o.approvals.status(id) !== 'pending') continue
      const call: SessionCall = { id: c.call.id, name: c.call.name, args: (c.call.args ?? {}) as Record<string, unknown> }
      out.push({ id, call, expiresAt: c.expiresAt })
    }
    return out
  }

  // One turn at a time per task: concurrent POSTs queue behind the running loop.
  run(): Promise<void> {
    const next = this.queue.then(() => this.runOnce())
    this.queue = next.catch(() => undefined)
    return next
  }

  setMode(mode: Mode): void {
    this.session.setMode(mode)
  }

  undone(paths: readonly string[]): void {
    for (const p of paths) this.undonePaths.add(p.replace(/\s+/g, ' '))
  }

  busy(): boolean {
    return this.stopper !== null
  }

  stop(): boolean {
    this.stopper?.abort()
    return this.stopper !== null
  }

  private async runExternal(external: ExternalTurn): Promise<void> {
    const turn = this.pendingUser.splice(0)
    this.stopper = new AbortController()
    // Claude's own session still believes its edits are on disk.
    const told = [...this.undonePaths]
    const note = told.length ? [`Note from Flisk Code: the person used Undo. These files are back as they were before your changes (a file you created is gone): ${told.join(', ')}`] : []
    try {
      const text = await external({
        taskId: this.id,
        session: this.claudeSession,
        prompt: [...note, ...turn.map((m) => m.content)].join('\n\n'),
        say: (m) => this.session.append(m),
        approve: (call, gone) => this.awaitApproval(call, gone),
        signal: this.stopper.signal,
      })
      this.history.push(...turn, { role: 'assistant', content: text })
      // A turn that failed throws before this line, so the note goes with the retry.
      for (const p of told) this.undonePaths.delete(p)
    } finally {
      this.stopper = null
    }
  }

  private async runOnce(): Promise<void> {
    const external = this.o.external?.()
    if (external) return this.runExternal(external)
    const snapshot = [...this.history]
    this.history.push(...this.pendingUser.splice(0))
    const before = this.history.length
    let result: Awaited<ReturnType<typeof runAgent>>
    try {
      result = await runAgent({
        chat: this.o.chat,
        execute: async (call) => (await this.exec({ id: call.id, name: call.name, args: call.args as Record<string, unknown> })).output,
        approve: async (call) => {
          const answer = await this.awaitApproval(call)
          // The decision log must show what ran without a person (ADR-118). If it cannot be written, nothing runs.
          if (answer === 'auto') {
            const detail = redact(JSON.stringify(call.args), this.knownKeys()).slice(0, 500)
            appendDecision(this.o.dataDir, 'autopilot-tool', { task: this.id, tool: call.name, call: call.id, decision: 'allow', auto: true, detail })
          }
          return answer !== false
        },
        messages: [...this.history],
        maxSteps: this.o.maxSteps ?? 6,
        tools: TOOLS,
      })
    } catch (err) {
      // A failed turn leaves no trace in the model history; the caller rolls back the transcript.
      this.history = snapshot
      throw err
    }
    this.history = result.messages
    // runAgent starts each turn CLEAN, so result.taint only reflects this turn. Keep a taint from an earlier turn.
    if (result.taint.tainted) this.taint = result.taint
    for (const m of result.messages.slice(before)) this.session.append({ role: m.role, content: m.content })
  }

  // Rolls the transcript back after a failed turn (routes-agent.ts). History was already restored by runOnce.
  truncate(length: number): void {
    this.session.truncate(length)
  }

  // Mints an approval on the approval origin and polls its status until a decision or expiry.
  // In Autopilot Code answers itself. The mode is read live, so switching back stops the next call of a running turn.
  // web_fetch is still asked about (ADR-113).
  private async awaitApproval(call: ProviderCall, gone?: AbortSignal): Promise<boolean | 'auto'> {
    if (this.session.mode === 'autopilot' && call.name !== 'web_fetch' && this.o.approvals.autopilot?.() === 'on') {
      return gone?.aborted ? false : 'auto'
    }
    const approvalId = this.o.approvals.open(approvalPayload(this.id, call))
    this.cards.set(approvalId, { call, expiresAt: Date.now() + (this.o.approvalTtlMs ?? 10 * 60 * 1000) })
    // The asker gave up (stopped, or Claude Code no longer waits): expire the card at once.
    const drop = () => this.o.approvals.cancel?.(approvalId)
    gone?.addEventListener('abort', drop, { once: true })
    if (gone?.aborted) drop()
    try {
      for (;;) {
        const st = this.o.approvals.status(approvalId)
        if (st === 'approved') return true
        if (st !== 'pending') return false
        await sleep(this.o.pollMs ?? 250)
      }
    } finally {
      gone?.removeEventListener('abort', drop)
      this.cards.delete(approvalId)
    }
  }
}

export interface AgentRuntime {
  openSession(taskId: string, mode: Mode): TaskAgent
  runTurn(taskId: string): Promise<void>
  undo: { listChanges: typeof listChanges; undoTask: typeof undoTask }
}

export function createAgentRuntime(o: RuntimeOpts): AgentRuntime {
  const agents = new Map<string, TaskAgent>()
  return {
    openSession: (taskId, mode) => {
      const agent = new TaskAgent(o, taskId, mode)
      agents.set(taskId, agent)
      return agent
    },
    runTurn: async (taskId) => {
      await agents.get(taskId)?.run()
    },
    undo: { listChanges, undoTask },
  }
}
