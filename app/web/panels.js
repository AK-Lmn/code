// Panel renderers. Each takes a view model from model.js and replaces the children of one container.
import {
  approvalCards,
  changeSummaryCard,
  goalCard,
  gitPanel,
  sidebarTasks,
  taskListKey,
  transcriptKey,
  transcriptRows,
  truncate,
  undoCard,
} from './model.js'
import { $, el, setStatus } from './dom.js'

// Last rendered keys. A refresh that changes nothing returns early, so focused controls and
// screen-reader position inside the list and transcript are not torn down every tick.
let lastTranscriptKey = undefined
const lastKeys = new Map()

// True when this panel already shows `key` inside `box`. Keys are per container, so a new container always renders.
function unchanged(name, box, key) {
  const prev = lastKeys.get(name)
  if (prev && prev.box === box && prev.key === key) return true
  lastKeys.set(name, { box, key })
  return false
}

function taskClass(t) {
  return t.active ? 'task-item active' : 'task-item'
}

function taskButton(t) {
  return el(
    'button',
    { type: 'button', class: taskClass(t), 'data-id': t.id, 'aria-current': String(t.active) },
    el('span', { class: 'task-title' }, t.title),
    el('span', { class: `badge ${t.state}` }, t.stateLabel),
  )
}

// Updates a button in place so a focused button keeps focus when its title or state changes.
function updateTaskButton(button, t) {
  button.className = taskClass(t)
  button.setAttribute('aria-current', String(t.active))
  const [title, badge] = button.children
  title.replaceChildren(document.createTextNode(t.title))
  badge.className = `badge ${t.state}`
  badge.replaceChildren(document.createTextNode(t.stateLabel))
}

let taskIds = null

// The data-id of the task button that holds focus inside the list, or null.
function focusedTaskId(box) {
  const active = document.activeElement
  return active && box.contains(active) ? active.getAttribute('data-id') : null
}

export function renderTasks(tasks, activeId) {
  const box = $('task-list')
  if (unchanged('tasks', box, taskListKey(tasks, activeId))) return
  const rows = sidebarTasks(tasks, activeId)
  const ids = rows.map((t) => t.id).join('\n')
  // Same ids in the same order: update the existing buttons. Only a changed list rebuilds its nodes.
  if (ids === taskIds && box.children.length === rows.length) {
    rows.forEach((t, i) => updateTaskButton(box.children[i].children[0], t))
  } else {
    taskIds = ids
    const focusedId = focusedTaskId(box)
    let restored = null
    box.replaceChildren(
      ...rows.map((t) => {
        const button = taskButton(t)
        if (t.id === focusedId) restored = button
        return el('li', {}, button)
      }),
    )
    // Rebuilding removes the focused button and drops focus to body; give it back to the same task.
    restored?.focus()
  }
  setStatus('sidebar-status', rows.length === 0 ? 'No tasks yet.' : '')
}

// #transcript is the aria-live="polite" container, so a render must not rebuild it. Row nodes are kept between
// renders: a new row is appended, and a changed row is updated in place. Screen readers then announce only the
// new or changed text, not the whole conversation again.
let transcriptBox = null
let transcriptEntries = [] // { key, sig, node } in DOM order

function rowNode(row) {
  if (row.kind === 'steps') {
    return el(
      'div',
      { class: 'steps' },
      el('div', {}, row.label),
      el('ol', {}, row.items.map((item) => el('li', {}, item.preview))),
    )
  }
  return el(
    'div',
    { class: row.role === 'user' ? 'message user' : 'message' },
    el('div', { class: 'message-label' }, row.label),
    el('p', { class: 'message-text' }, row.text),
  )
}

// Keeps the existing node and swaps in the new contents, so the node itself stays in the live region.
function updateRowNode(node, row) {
  const fresh = rowNode(row)
  node.className = fresh.className
  node.replaceChildren(...Array.from(fresh.children))
}

export function renderTranscript(messages, hasTask) {
  const box = $('transcript')
  const key = hasTask ? transcriptKey(messages) : null
  if (key === lastTranscriptKey) return
  lastTranscriptKey = key
  if (box !== transcriptBox) {
    transcriptBox = box
    transcriptEntries = []
  }
  if (!hasTask) {
    transcriptEntries = []
    box.replaceChildren(el('p', { class: 'muted' }, 'Start a task to see its transcript.'))
    return
  }
  const rows = transcriptRows(messages)
  if (rows.length === 0) {
    transcriptEntries = []
    box.replaceChildren(el('p', { class: 'muted' }, 'No messages yet.'))
    return
  }
  const previous = new Map(transcriptEntries.map((e) => [e.key, e]))
  const next = rows.map((row) => {
    const sig = JSON.stringify(row)
    const old = previous.get(row.key)
    if (!old) return { key: row.key, sig, node: rowNode(row) }
    if (old.sig !== sig) {
      updateRowNode(old.node, row)
      old.sig = sig
    }
    return old
  })
  const kept = Array.from(box.children)
  const prefixKept = kept.length <= next.length && kept.every((node, i) => node === next[i].node)
  transcriptEntries = next
  if (prefixKept) box.append(...next.slice(kept.length).map((e) => e.node))
  else box.replaceChildren(...next.map((e) => e.node))
}

export function renderGoal(goal) {
  const card = goalCard(goal ?? null)
  const box = $('goal-panel')
  if (!card) {
    box.replaceChildren(el('p', { class: 'muted' }, 'No goal for this task.'))
    return
  }
  box.replaceChildren(
    el('p', { class: 'message-text' }, card.text),
    el('span', { class: `badge ${card.tone}` }, card.stateLabel),
    el('progress', { value: card.progress.done, max: Math.max(card.progress.total, 1), 'aria-label': 'Checklist progress' }),
    el('p', { class: 'muted small' }, `${card.progress.done} of ${card.progress.total} checklist items`),
    el(
      'ul',
      { class: 'checklist' },
      card.checklist.map((i) => el('li', { class: i.done ? 'done' : '' }, i.label)),
    ),
    el('p', { class: 'muted small' }, `Budget: ${card.budget.used} of ${card.budget.ceiling} ${card.budget.unit}`),
    card.lastVerify ? el('p', { class: 'small' }, `${card.lastVerify.label}: ${card.lastVerify.detail}`) : null,
  )
}

// Git data has no endpoint yet, so callers pass null and the panel shows a placeholder.
export function renderGit(git) {
  const box = $('git-panel')
  if (!git) {
    box.replaceChildren(el('p', { class: 'muted small' }, 'Git status is not available yet.'))
    return
  }
  const p = gitPanel(git)
  box.replaceChildren(
    el('p', {}, `Branch: ${p.branch}`),
    el('p', { class: 'small' }, p.title),
    el('ul', { class: 'git-list' }, p.changes.map((c) => el('li', {}, el('span', { class: 'label' }, `${c.label} `), c.path))),
    el('ul', { class: 'git-list' }, p.commits.map((c) => el('li', {}, `${c.hash} ${c.subject}`))),
  )
}

export function renderApprovals(pending) {
  const cards = approvalCards(pending, Date.now())
  const box = $('approval-cards')
  if (unchanged('approvals', box, JSON.stringify(cards.map((c) => [c.id, c.title, c.summary, c.expired, Math.ceil(c.remainingMs / 1000)])))) return
  if (cards.length === 0) {
    box.replaceChildren(el('p', { class: 'muted small' }, 'Nothing waiting for approval.'))
    return
  }
  box.replaceChildren(
    ...cards.map((c) =>
      el(
        'div',
        { class: c.expired ? 'approval expired' : 'approval' },
        el('strong', {}, c.title),
        el('code', {}, c.summary),
        el('span', { class: 'muted small' }, c.expired ? 'Expired' : `Expires in ${Math.ceil(c.remainingMs / 1000)} s`),
        el('span', { class: 'muted small' }, 'Decide on the approval page.'),
      ),
    ),
  )
}

export function renderChanges(summary) {
  const card = changeSummaryCard(summary)
  $('undo-button').hidden = !card || card.empty
  const box = $('change-summary')
  if (unchanged('changes', box, JSON.stringify(card))) return
  if (!card) {
    box.replaceChildren(el('p', { class: 'muted small' }, 'No changes recorded.'))
    return
  }
  box.replaceChildren(
    el('p', {}, `${card.title} (${card.stat})`),
    el('ul', { class: 'file-list' }, card.files.map((f) => el('li', {}, `${f.path} ${f.stat}`))),
  )
}

export function renderUndoResult(result) {
  const card = undoCard(result)
  $('undo-result').replaceChildren(
    ...(card
      ? [
          el(
            'div',
            { class: card.status === 'refused' ? 'result refused' : 'result' },
            el('strong', {}, card.title),
            card.reason ? el('p', { class: 'small' }, truncate(card.reason, 300)) : null,
          ),
        ]
      : []),
  )
}
