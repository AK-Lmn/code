// Pure UI view-model (backlog 7, part 1). Maps task, message, approval, change-summary and goal data
// (shapes from packages/core/src/session.ts, undo.ts and goal.ts) into render-ready plain objects.
// No DOM access and no HTML strings: every field is text or data for the renderer to place.
// Inputs are read, never mutated. Only Date.now() is read, and only when `now` is not passed.

export const PREVIEW_MAX = 160
export const TASK_STATES = ['idle', 'running', 'done', 'stopped']

const TASK_LABEL = { idle: 'Idle', running: 'Running', done: 'Done', stopped: 'Stopped' }
const ROLE_LABEL = { user: 'You', assistant: 'Assistant', tool: 'Tool' }
const GIT_LABEL = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', '??': 'Untracked' }
const GOAL_STATE = {
  idle: { label: 'Not started', tone: 'idle' },
  running: { label: 'Working', tone: 'busy' },
  verifying: { label: 'Verifying', tone: 'busy' },
  done: { label: 'Done', tone: 'ok' },
  'stopped-budget': { label: 'Stopped: budget used up', tone: 'stopped' },
  'stopped-user': { label: 'Stopped by you', tone: 'stopped' },
}
const GOAL_TERMINAL = ['done', 'stopped-budget', 'stopped-user']

// Cuts text to max characters, ending with an ellipsis when it had to cut.
export function truncate(text, max = PREVIEW_MAX) {
  const s = String(text ?? '')
  if (max <= 0) return ''
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`
}

export function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// Compact age of a timestamp in ms: now, 2m, 1h, 3d. Empty when there is no usable timestamp.
export function relativeTime(updatedAtMs, nowMs = Date.now()) {
  const at = Number(updatedAtMs)
  if (!Number.isFinite(at) || at <= 0) return ''
  const mins = Math.max(0, Math.floor(((Number(nowMs) - at) || 0) / 60_000))
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

// Tasks are { id, title?, state?, updatedAt?, goal? }. Newest first; the active task is flagged.
export function sidebarTasks(tasks = [], activeId = null, now = Date.now()) {
  return tasks
    .map((t) => {
      const state = TASK_STATES.includes(t.state) ? t.state : 'idle'
      const updatedAt = Number(t.updatedAt) || 0
      return {
        id: String(t.id),
        title: truncate(t.title || t.goal?.text || 'Untitled task', 60),
        state,
        stateLabel: TASK_LABEL[state],
        active: t.id === activeId,
        updatedAt,
        time: relativeTime(updatedAt, now),
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

// Messages are { role, content } from Session.messages. Consecutive tool messages fold into one steps group.
export function transcriptRows(messages = []) {
  const rows = []
  let steps = null
  messages.forEach((m, i) => {
    const text = String(m.content ?? '')
    if (m.role === 'tool') {
      if (steps === null) {
        steps = { kind: 'steps', key: `steps-${i}`, items: [] }
        rows.push(steps)
      }
      steps.items.push({ key: `m-${i}`, text, preview: truncate(text, 120) })
      return
    }
    steps = null
    rows.push({ kind: 'message', key: `m-${i}`, role: m.role, label: ROLE_LABEL[m.role] ?? String(m.role), text })
  })
  for (const r of rows) {
    if (r.kind === 'steps') r.label = plural(r.items.length, 'step')
  }
  return rows
}

const LINE_VERB = /^(Not done|Ran|Wrote|Updated|Explored|Edited|Read)\b:?\s*/
const LINE_FILE = /[\w.-]+\.(?:html|css|js|ts|tsx|json|md)/g

// One tool line, taken apart for the renderer. `failed` is true however the line is then drawn, and a call that
// never ran ("Not done: ...") keeps those words instead of a file chip.
export function toolLineView(text, fallback = 'Other') {
  const s = String(text ?? '')
  const m = s.match(LINE_VERB)
  const verb = m?.[1] ?? fallback
  const rest = s.slice(m?.[0].length ?? 0).replace(/\s*Failed$/, '')
  const files = verb === 'Wrote' || verb === 'Updated' || verb === 'Edited' ? (rest.match(LINE_FILE) ?? []) : []
  const stat = rest.match(/\+\d+(?: -\d+)?$/)?.[0] ?? ''
  const [added, removed] = stat ? stat.split(' ') : []
  return { verb, rest, files, added, removed, failed: /\sFailed$/.test(s), refused: verb === 'Not done' }
}

// Cheap keys for skipping re-renders: equal keys mean the rendered DOM would be identical.
export function taskListKey(tasks = [], activeId = null) {
  return JSON.stringify(sidebarTasks(tasks, activeId).map((t) => [t.id, t.title, t.state, t.active]))
}

export function transcriptKey(messages = []) {
  return JSON.stringify(
    transcriptRows(messages).map((r) => (r.kind === 'steps' ? [r.key, r.items.map((i) => [i.key, i.text])] : [r.key, r.role, r.text])),
  )
}

// Short, human-readable summary of a tool call's arguments. Known keys win over raw JSON.
export function argsSummary(args = {}) {
  const a = args ?? {}
  if (typeof a.path === 'string') return a.path
  if (typeof a.url === 'string') return a.url
  if (Array.isArray(a.argv)) return a.argv.map(String).join(' ')
  let json
  try {
    json = JSON.stringify(a)
  } catch {
    json = '[unserializable arguments]'
  }
  return truncate(json ?? '{}', 400)
}

// PendingApproval is { id, call: { name, args }, expiresAt } from Session.pending().
export function approvalCards(pending = [], now = Date.now()) {
  return pending.map((p) => {
    const tool = String(p.call?.name ?? 'unknown')
    // An approval without a usable deadline has nothing left to approve, so it reads as expired.
    const expiresAt = Number(p.expiresAt)
    const known = Number.isFinite(expiresAt)
    return {
      id: String(p.id),
      tool,
      title: `Approve ${tool}?`,
      summary: argsSummary(p.call?.args ?? {}),
      remainingMs: known ? Math.max(0, expiresAt - now) : 0,
      expired: !known || expiresAt <= now,
    }
  })
}

// Missing or non-numeric counts read as 0.
const count = (v) => Math.max(0, Number(v) || 0)

// ChangeSummary is { task, files: [{ path, added, removed }], added, removed } from undo.ts.
export function changeSummaryCard(summary) {
  if (!summary) return null
  const files = (summary.files ?? []).map((f) => {
    const added = count(f.added)
    const removed = count(f.removed)
    return { path: String(f.path), added, removed, stat: `+${added} -${removed}` }
  })
  const total = (key) => files.reduce((n, f) => n + f[key], 0)
  const added = summary.added == null ? total('added') : count(summary.added)
  const removed = summary.removed == null ? total('removed') : count(summary.removed)
  return {
    task: String(summary.task),
    files,
    added,
    removed,
    stat: `+${added} -${removed}`,
    title: plural(files.length, 'file') + ' changed',
    empty: files.length === 0,
  }
}

// UndoResult is { status: 'undone' | 'refused', summary, reason? } from undo.ts.
export function undoCard(result) {
  if (!result) return null
  const summary = changeSummaryCard(result.summary)
  if (result.status === 'undone') return { status: 'undone', title: 'Changes undone', reason: null, summary }
  return { status: 'refused', title: 'Undo refused', reason: String(result.reason ?? ''), summary }
}

// Git panel from git_read output: { branch, changes: [{ path, status }], commits: [{ hash, subject }] }.
export function gitPanel(git = {}) {
  const changes = (git.changes ?? []).map((c) => ({
    path: String(c.path),
    status: String(c.status),
    label: GIT_LABEL[c.status] ?? String(c.status),
  }))
  return {
    branch: String(git.branch ?? 'detached'),
    clean: changes.length === 0,
    title: changes.length === 0 ? 'Working tree clean' : plural(changes.length, 'change'),
    changes,
    commits: (git.commits ?? []).map((c) => ({
      hash: String(c.hash ?? '').slice(0, 7),
      subject: truncate(c.subject, 100),
    })),
  }
}

const percent = (part, whole) => (whole <= 0 ? 100 : Math.min(100, Math.max(0, Math.round((part / whole) * 100) || 0)))

// Elapsed milliseconds as a compact age: 45s, 2m, 1h. Empty when there is no usable duration.
function elapsedLabel(ms) {
  const n = Number(ms)
  if (ms === null || ms === undefined || !Number.isFinite(n) || n <= 0) return ''
  const secs = Math.floor(n / 1000)
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h`
}

// Token count as 89K tokens, or 950 tokens below one thousand. Empty when the count is not a number.
function tokensLabel(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return ''
  const v = Math.max(0, Math.round(Number(n)))
  return v >= 1000 ? `${Math.round(v / 1000)}K tokens` : `${v} tokens`
}

// Goal from goal.ts. Verify is offered only while running with every item ticked (requestVerify rules).
// Missing text, state, budget or counts never reach the view as "null" or "undefined": they come out empty or zero.
export function goalCard(goal, taskState = null) {
  if (!goal) return null
  const items = goal.checklist ?? []
  const done = items.filter((i) => i.done).length
  const total = items.length
  const ceiling = count(goal.budget?.budget?.ceiling)
  const used = count(goal.budget?.budget?.used)
  // A run that finished leaves the goal 'running'; the task being idle means nothing is working on it any more.
  const settled = goal.state === 'running' && taskState === 'idle'
  const known = settled ? { label: 'Idle', tone: 'idle' } : goal.state === null || goal.state === undefined ? null : GOAL_STATE[goal.state] ?? { label: String(goal.state), tone: 'idle' }
  const stateLabel = known?.label ?? ''
  const lv = goal.lastVerify
  const steps = total > 0 ? `${done}/${total}` : ''
  const elapsed = elapsedLabel(goal.elapsedMs)
  const tokens = tokensLabel(goal.tokens)
  return {
    text: goal.text === null || goal.text === undefined ? '' : String(goal.text),
    state: goal.state ?? null,
    stateLabel,
    statusLabel: goal.state === 'done' ? 'Complete' : stateLabel,
    tone: known?.tone ?? 'idle',
    terminal: GOAL_TERMINAL.includes(goal.state),
    checklist: items.map((i) => ({
      id: String(i.id),
      label: i.label === null || i.label === undefined ? '' : String(i.label),
      done: Boolean(i.done),
    })),
    progress: { done, total, percent: percent(done, total) },
    meta: [steps, elapsed, tokens].filter(Boolean).join(' · '),
    canRequestVerify: goal.state === 'running' && done === total,
    verifyArgv: goal.verify ? [...goal.verify] : null,
    lastVerify: lv
      ? { passed: Boolean(lv.passed), label: lv.passed ? 'Verify passed' : 'Verify failed', detail: truncate(lv.detail ?? '', 400) }
      : null,
    budget: {
      unit: goal.budget?.unit || 'steps',
      used,
      ceiling,
      remaining: Math.max(0, ceiling - used),
      percent: percent(used, ceiling),
    },
  }
}
