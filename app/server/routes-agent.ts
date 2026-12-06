// Agent route handler factory for /api/tasks, /api/tasks/:id/messages, /mode and /stop, /api/autopilot, /api/approvals and /api/undo.
// Mounted by index.ts behind guard(). Every dependency is injected as a narrow port, so this module never
// imports the executor and never touches the filesystem directly. GET /api/approvals is the ADR-109 Decision 6 re-plan.
// Approval decisions are NOT made here: they happen on the approval origin (ADR-105).
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import type { Mode } from '../../packages/core/src/gate'
import type { Goal, GoalInput } from '../../packages/core/src/goal'
import type { ChangeSummary, UndoResult } from '../../packages/core/src/undo'
import type { Message, PendingApproval } from '../../packages/core/src/session'
import { payloadHash } from './approval'

function realpathOrSelf(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

export interface AgentSession {
  readonly id: string
  readonly messages: readonly Message[]
  append(msg: Message): void
  /** Drops transcript entries after `length`; a failed turn is rolled back this way. */
  truncate?(length: number): void
  pending(): readonly PendingApproval[]
  /** True while a turn that can be stopped is running. */
  busy?(): boolean
  /** Stops that turn. False when there was nothing to stop. */
  stop?(): boolean
  /** The permission mode of the turns from now on. Set by the UI only. */
  setMode?(mode: Mode): void
  /** The person put these files back with Undo. The agent is told with the next message. */
  undone?(paths: readonly string[]): void
}

export interface GoalOps {
  createGoal(input: GoalInput): Goal
  start(g: Goal): Goal
}

export interface UndoOps {
  listChanges(dir: string, task: string): ChangeSummary
  undoTask(dir: string, task: string): UndoResult
}

export interface AgentRouteDeps {
  /** Builds a Session for a task. The caller supplies the executor here, not this module. */
  openSession(taskId: string, mode: Mode): AgentSession
  goal: GoalOps
  undo: UndoOps
  /** Read-only lookup of an approval's state on the approval origin. */
  approvals: { status(id: string): string }
  /** Autopilot on the approval origin: its state, and a request for the person to confirm it there. Absent: off. */
  autopilot?: { state(): string; request(): string }
  /** Journal directory passed to undo.ts. */
  journalDir: string
  /** Project directory; change paths are shown relative to it. */
  projectRoot?: string
  /** Runs the agent loop for one user message. Awaited by the POST handler; absent means no loop (tests). */
  runTurn?: (taskId: string) => Promise<void>
  newId?: () => string
  /** Server-side log line for a failed request. The caller redacts it; this module never logs secrets itself. */
  log?: (line: string) => void
}

interface TaskRecord {
  readonly id: string
  mode: Mode
  /** Turns running or queued for this task. */
  turns: number
  goal: Goal
  readonly session: AgentSession
}

const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
const json = (v: unknown, status = 200) => Response.json(v, { status, headers: HEADERS })
const notAllowed = () => json({ error: 'method not allowed' }, 405)

class InputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InputError'
  }
}

// Domain errors that are safe to show to the client. Matches GoalError by name and code, without importing it.
// Largest user message the server accepts, in characters. Longer input is refused before any turn runs.
export const MAX_MESSAGE_CHARS = 20_000

function clientCode(err: unknown): string | null {
  if (err instanceof InputError) return 'invalid-input'
  if (err instanceof Error && err.name === 'GoalError' && 'code' in err) return String((err as { code: unknown }).code)
  return null
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    throw new InputError('body must be JSON')
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new InputError('body must be an object')
  return body as Record<string, unknown>
}

// 'plan' no longer exists: a task or page saved with it gets the asking mode.
function parseMode(v: unknown): Mode {
  if (v === undefined || v === 'plan' || v === 'ask') return 'ask'
  if (v === 'autopilot') return v
  throw new InputError('mode must be ask or autopilot')
}

function describeError(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err)
}

function summary(t: TaskRecord) {
  return { id: t.id, mode: t.mode, working: t.turns > 0, goal: t.goal, messages: t.session.messages.length, ...(t.session.busy?.() ? { canStop: true } : {}) }
}

export function createAgentRoutes(deps: AgentRouteDeps) {
  const tasks = new Map<string, TaskRecord>()
  const newId = deps.newId ?? randomUUID

  function lookup(id: string): TaskRecord | null {
    return tasks.get(id) ?? null
  }

  // The main page renders model output, so it cannot turn Autopilot on by itself (ADR-105, ADR-126).
  const unconfirmed = (mode: Mode): Response | null =>
    mode === 'autopilot' && deps.autopilot?.state() !== 'on'
      ? json({ error: 'Confirm Autopilot on the approvals page first.', code: 'autopilot-not-confirmed' }, 403)
      : null

  async function changeMode(task: TaskRecord, req: Request): Promise<Response> {
    const body = await readJson(req)
    if (body.mode === undefined) throw new InputError('mode is required')
    const mode = parseMode(body.mode)
    const refused = unconfirmed(mode)
    if (refused) return refused
    task.mode = mode
    task.session.setMode?.(mode)
    return json(summary(task))
  }

  async function createTask(req: Request): Promise<Response> {
    const body = await readJson(req)
    if (body.goal === null || typeof body.goal !== 'object') throw new InputError('goal object required')
    const mode = parseMode(body.mode)
    const refused = unconfirmed(mode)
    if (refused) return refused
    const goal = deps.goal.createGoal(body.goal as GoalInput)
    const id = newId()
    const session = deps.openSession(id, mode)
    const task: TaskRecord = { id, mode, turns: 0, goal, session }
    tasks.set(id, task)
    return json(summary(task), 201)
  }

  async function appendMessage(task: TaskRecord, req: Request): Promise<Response> {
    const body = await readJson(req)
    if (typeof body.content !== 'string' || body.content.trim() === '') throw new InputError('content must be a non-empty string')
    if (body.content.length > MAX_MESSAGE_CHARS) {
      return json({ error: `message is too long (${body.content.length} characters; the limit is ${MAX_MESSAGE_CHARS}). Shorten it or paste it as a file in the project.`, code: 'message-too-long' }, 413)
    }
    // A second turn would queue behind a long run, and its rollback could cut that run's transcript.
    if (task.session.busy?.()) return json({ error: 'Claude is still working on this task. Wait for it, or press Stop.', code: 'busy' }, 409)
    if (body.mode !== undefined) {
      const mode = parseMode(body.mode)
      const refused = unconfirmed(mode)
      if (refused) return refused
      task.mode = mode
      task.session.setMode?.(task.mode)
    }
    const transcriptBefore = task.session.messages.length
    const goalBefore = task.goal
    task.session.append({ role: 'user', content: body.content })
    if (task.goal.state === 'idle') task.goal = deps.goal.start(task.goal)
    task.turns++
    try {
      if (deps.runTurn) await deps.runTurn(task.id)
    } catch (err) {
      // Roll the transcript and the goal back, so a retry is not a duplicate bubble and the goal can start again.
      task.session.truncate?.(transcriptBefore)
      task.goal = goalBefore
      deps.log?.(`turn failed for task ${task.id}: ${describeError(err)}`)
      // No key saved: say what to do, instead of the generic retry message.
      if ((err as { code?: unknown }).code === 'no-key') {
        return json({ error: 'No API key is saved. Add one in Settings, then send your message again.', code: 'no-key' }, 409)
      }
      const e = err as { name?: string; status?: unknown; kind?: unknown; hint?: unknown }
      // An outside agent's failure carries its own safe sentence (never a token or a credential).
      if (e?.name === 'AgentError' && typeof e.hint === 'string') return json({ error: e.hint, code: 'agent-failed', detail: { agent: true } }, 502)
      const detail = e?.name === 'InferenceError' && typeof e.status === 'number' ? { status: e.status, kind: String(e.kind ?? '') } : undefined
      return json({ error: 'agent turn failed, retry the message', code: 'turn-failed', ...(detail ? { detail } : {}) }, 502)
    } finally {
      task.turns--
    }
    return json(summary(task), 201)
  }

  // Journal paths are real paths; the project root may be a symlinked form of it (macOS /var -> /private/var).
  function relative(summaryOut: ChangeSummary): ChangeSummary {
    const root = deps.projectRoot
    if (!root) return summaryOut
    const prefixes = [...new Set([root, realpathOrSelf(root)])].map((r) => (r.endsWith('/') ? r : `${r}/`))
    const files = summaryOut.files.map((f) => {
      const hit = prefixes.find((pre) => f.path.startsWith(pre))
      return hit ? { ...f, path: f.path.slice(hit.length) } : f
    })
    return { ...summaryOut, files }
  }

  async function undoRoute(req: Request, searchParams: URLSearchParams): Promise<Response> {
    if (req.method === 'GET') {
      const task = searchParams.get('task') ?? ''
      if (task === '') throw new InputError('task query parameter required')
      if (!lookup(task)) return json({ error: 'unknown task' }, 404)
      const summaryOut = deps.undo.listChanges(deps.journalDir, task)
      return json(relative(summaryOut))
    }
    if (req.method === 'POST') {
      const body = await readJson(req)
      if (typeof body.task !== 'string' || body.task === '') throw new InputError('task must be a non-empty string')
      const task = lookup(body.task)
      if (!task) return json({ error: 'unknown task' }, 404)
      if (task.session.busy?.()) {
        return json({ status: 'refused', reason: 'Claude is still working on this task. Press Stop first.', summary: deps.undo.listChanges(deps.journalDir, body.task) }, 409)
      }
      const result = deps.undo.undoTask(deps.journalDir, body.task)
      if (result.status === 'undone') task.session.undone?.(relative(result.summary).files.map((f) => f.path))
      return json(result, result.status === 'undone' ? 200 : 409)
    }
    return notAllowed()
  }

  function approvalsRoute(req: Request, searchParams: URLSearchParams): Response {
    if (req.method === 'POST') return json({ error: 'decisions are made on the approval origin' }, 405)
    if (req.method !== 'GET') return notAllowed()
    const task = lookup(searchParams.get('task') ?? '')
    if (!task) return json({ error: 'unknown task' }, 404)
    // Rows carry the exact arguments and the hash the approve page must echo, so the user sees what they allow.
    // The payload shape mirrors approvalPayload() in agent-runtime.ts; routes-agent.test pins the equality.
    const approvals = task.session.pending().map((p) => ({
      id: p.id,
      tool: p.call.name,
      args: p.call.args,
      payloadSha256: payloadHash({ task: task.id, tool: p.call.name, args: p.call.args }),
      expiresAt: p.expiresAt,
      status: deps.approvals.status(p.id),
    }))
    return json({ approvals })
  }

  async function taskMessages(task: TaskRecord, req: Request): Promise<Response> {
    if (req.method === 'GET') return json({ messages: task.session.messages })
    if (req.method === 'POST') return appendMessage(task, req)
    return notAllowed()
  }

  // Returns null for paths this factory does not own, so the caller can fall through to other routes.
  return async function handleAgentRoute(req: Request): Promise<Response | null> {
    const url = new URL(req.url)
    const { pathname, searchParams } = url
    const msgMatch = /^\/api\/tasks\/([^/]+)\/messages$/.exec(pathname)
    const stopMatch = /^\/api\/tasks\/([^/]+)\/stop$/.exec(pathname)
    const modeMatch = /^\/api\/tasks\/([^/]+)\/mode$/.exec(pathname)
    const owned = pathname === '/api/tasks' || msgMatch !== null || stopMatch !== null || modeMatch !== null || pathname === '/api/autopilot' || pathname === '/api/approvals' || pathname === '/api/undo'
    if (!owned) return null
    try {
      if (pathname === '/api/tasks') {
        if (req.method === 'GET') return json({ tasks: [...tasks.values()].map(summary) })
        if (req.method === 'POST') return await createTask(req)
        return notAllowed()
      }
      if (msgMatch) {
        const task = lookup(msgMatch[1])
        if (!task) return json({ error: 'unknown task' }, 404)
        return await taskMessages(task, req)
      }
      if (stopMatch) {
        if (req.method !== 'POST') return notAllowed()
        const task = lookup(stopMatch[1])
        if (!task) return json({ error: 'unknown task' }, 404)
        return json({ stopped: task.session.stop?.() ?? false })
      }
      if (modeMatch) {
        if (req.method !== 'POST') return notAllowed()
        const task = lookup(modeMatch[1])
        if (!task) return json({ error: 'unknown task' }, 404)
        return await changeMode(task, req)
      }
      if (pathname === '/api/autopilot') {
        if (req.method === 'GET') return json({ state: deps.autopilot?.state() ?? 'off' })
        if (req.method === 'POST') return json({ state: deps.autopilot?.request() ?? 'off' })
        return notAllowed()
      }
      if (pathname === '/api/approvals') return approvalsRoute(req, searchParams)
      return await undoRoute(req, searchParams)
    } catch (err) {
      const code = clientCode(err)
      if (code !== null) return json({ error: (err as Error).message, code }, 400)
      deps.log?.(`request failed: ${describeError(err)}`)
      return json({ error: 'internal error' }, 500)
    }
  }
}
