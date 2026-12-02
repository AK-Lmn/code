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
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`
}

export function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// Tasks are { id, title?, state?, updatedAt?, goal? }. Newest first; the active task is flagged.
export function sidebarTasks(tasks = [], activeId = null) {
  return tasks
    .map((t) => {
      const state = TASK_STATES.includes(t.state) ? t.state : 'idle'
      return {
        id: String(t.id),
        title: truncate(t.title || t.goal?.text || 'Untitled task', 60),
        state,
        stateLabel: TASK_LABEL[state],
        active: t.id === activeId,
        updatedAt: Number(t.updatedAt) || 0,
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
  if (typeof args.path === 'string') return args.path
  if (typeof args.url === 'string') return args.url
  if (Array.isArray(args.argv)) return args.argv.map(String).join(' ')
  let json
  try {
    json = JSON.stringify(args)
  } catch {
    json = '[unserializable arguments]'
  }
  return truncate(json ?? '{}', 400)
}

// PendingApproval is { id, call: { name, args }, expiresAt } from Session.pending().
export function approvalCards(pending = [], now = Date.now()) {
  return pending.map((p) => {
    const tool = String(p.call?.name ?? 'unknown')
    return {
      id: String(p.id),
      tool,
      title: `Approve ${tool}?`,
      summary: argsSummary(p.call?.args ?? {}),
      remainingMs: Math.max(0, Number(p.expiresAt) - now),
      expired: Number(p.expiresAt) <= now,
    }
  })
}

// ChangeSummary is { task, files: [{ path, added, removed }], added, removed } from undo.ts.
export function changeSummaryCard(summary) {
  if (!summary) return null
  const files = (summary.files ?? []).map((f) => ({
    path: String(f.path),
    added: f.added,
    removed: f.removed,
    stat: `+${f.added} -${f.removed}`,
  }))
  return {
    task: String(summary.task),
    files,
    added: summary.added,
    removed: summary.removed,
    stat: `+${summary.added} -${summary.removed}`,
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
      hash: String(c.hash).slice(0, 7),
      subject: truncate(c.subject, 100),
    })),
  }
}

const percent = (part, whole) => (whole <= 0 ? 100 : Math.min(100, Math.round((part / whole) * 100)))

// Goal from goal.ts. Verify is offered only while running with every item ticked (requestVerify rules).
export function goalCard(goal) {
  if (!goal) return null
  const items = goal.checklist ?? []
  const done = items.filter((i) => i.done).length
  const total = items.length
  const ceiling = goal.budget?.budget?.ceiling ?? 0
  const used = goal.budget?.budget?.used ?? 0
  const state = GOAL_STATE[goal.state] ?? { label: String(goal.state), tone: 'idle' }
  const lv = goal.lastVerify
  return {
    text: String(goal.text),
    state: goal.state,
    stateLabel: state.label,
    tone: state.tone,
    terminal: GOAL_TERMINAL.includes(goal.state),
    checklist: items.map((i) => ({ id: String(i.id), label: String(i.label), done: Boolean(i.done) })),
    progress: { done, total, percent: percent(done, total) },
    canRequestVerify: goal.state === 'running' && done === total,
    verifyArgv: goal.verify ? [...goal.verify] : null,
    lastVerify: lv
      ? { passed: Boolean(lv.passed), label: lv.passed ? 'Verify passed' : 'Verify failed', detail: truncate(lv.detail ?? '', 400) }
      : null,
    budget: {
      unit: goal.budget?.unit ?? 'steps',
      used,
      ceiling,
      remaining: Math.max(0, ceiling - used),
      percent: percent(used, ceiling),
    },
  }
}
