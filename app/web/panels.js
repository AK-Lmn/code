// Panel renderers. Each takes a view model from model.js and replaces the children of one container.
import {
  approvalCards,
  changeSummaryCard,
  goalCard,
  sidebarTasks,
  transcriptRows,
  truncate,
  undoCard,
} from './model.js'
import { $, el, setStatus } from './dom.js'
import { groupSteps } from './step-groups.js'
import { buildTaskList } from './tasks-list.js'

// updatedAt arrives as epoch milliseconds (0 when unknown). Returns ISO 8601 for tasks-list.js, or '' when unknown.
export function isoOrEmpty(ms) {
  const n = Number(ms)
  if (!(n > 0)) return ''
  const d = new Date(n)
  return Number.isFinite(d.getTime()) ? d.toISOString() : ''
}

// flags is { [id]: {pinned, archived} } from the tasks-meta sidecar. Pinned rows sort first, archived rows stay hidden.
export function renderTasks(tasks, activeId, flags = {}) {
  const view = new Map(sidebarTasks(tasks, activeId).map((t) => [t.id, t]))
  const rows = buildTaskList(
    tasks.map((t) => ({
      id: String(t.id),
      goal: view.get(String(t.id))?.title ?? '',
      updatedAt: isoOrEmpty(t.updatedAt),
    })),
    flags,
    { now: Date.now() },
  )
  $('task-list').replaceChildren(
    ...rows.map((r) => {
      const t = view.get(r.id) ?? { title: r.goal, state: 'idle', stateLabel: '', active: false }
      const classes = ['task-item']
      if (t.active) classes.push('active')
      if (r.pinned) classes.push('pinned')
      return el(
        'li',
        {},
        el(
          'button',
          { type: 'button', class: classes.join(' '), 'data-id': r.id, 'aria-current': t.active ? 'true' : false },
          el('span', { class: 'task-title' }, t.title),
          el('span', { class: `badge ${t.state}` }, t.stateLabel),
          r.pinned ? el('span', { class: 'task-pin muted small' }, 'Pinned') : null,
          r.age ? el('span', { class: 'task-age muted small', title: r.updatedAt }, r.age) : null,
        ),
      )
    }),
  )
  setStatus('sidebar-status', rows.length === 0 ? 'No tasks yet.' : '')
}

export function renderTranscript(messages, hasTask) {
  const box = $('transcript')
  if (!hasTask) {
    box.replaceChildren(el('p', { class: 'muted' }, 'Start a task to see its transcript.'))
    return
  }
  const rows = groupSteps(transcriptRows(messages))
  box.replaceChildren(
    ...rows.map((row) => {
      if (row.kind === 'group') {
        return el(
          'div',
          { class: `steps step-group ${row.category}` },
          el('div', { class: 'step-group-label' }, row.label),
          row.detail ? el('div', { class: 'muted small' }, row.detail) : null,
          el('ol', {}, row.items.map((item) => el('li', {}, item.preview))),
        )
      }
      return el(
        'div',
        { class: row.role === 'user' ? 'message user' : 'message' },
        el('div', { class: 'message-label' }, row.label),
        el('p', { class: 'message-text' }, row.text),
      )
    }),
  )
  if (rows.length === 0) box.append(el('p', { class: 'muted' }, 'No messages yet.'))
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

// Takes the buildGitPanelView output (git-panel-view.js), or null before the first load.
export function renderGit(p) {
  const box = $('git-panel')
  if (!p) {
    box.replaceChildren(el('p', { class: 'muted small' }, 'Git status is not available yet.'))
    return
  }
  if (p.error) {
    box.replaceChildren(el('p', { class: 'small' }, p.title), el('p', { class: 'muted small' }, p.error))
    return
  }
  box.replaceChildren(
    el('p', { class: 'small' }, p.title),
    el('p', {}, `Branch: ${p.branchLabel}`),
    p.syncLabel ? el('p', { class: 'small' }, p.syncLabel) : null,
    p.empty
      ? el('p', { class: 'muted small' }, p.emptyText)
      : el('p', { class: 'small' }, p.summary),
    el(
      'ul',
      { class: 'git-list' },
      p.rows.map((r) => el('li', { title: r.key }, el('span', { class: 'label' }, `${r.statusLabel} `), r.path, ` ${r.stats}`)),
    ),
    p.commitDraft ? el('pre', { class: 'git-draft' }, p.commitDraft) : null,
    p.sensitive.length
      ? el('p', { class: 'muted small' }, `Sensitive: ${p.sensitive.join(', ')}`)
      : null,
  )
}

export function renderApprovals(pending) {
  const cards = approvalCards(pending, Date.now())
  const box = $('approval-cards')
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
