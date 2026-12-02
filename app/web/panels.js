// Panel renderers. Each takes a view model from model.js and replaces the children of one container.
import {
  approvalCards,
  changeSummaryCard,
  goalCard,
  gitPanel,
  sidebarTasks,
  transcriptRows,
  truncate,
  undoCard,
} from './model.js'
import { $, el, setStatus } from './dom.js'
import { groupSteps } from './step-groups.js'

export function renderTasks(tasks, activeId) {
  const rows = sidebarTasks(tasks, activeId)
  $('task-list').replaceChildren(
    ...rows.map((t) =>
      el(
        'li',
        {},
        el(
          'button',
          { type: 'button', class: t.active ? 'task-item active' : 'task-item', 'data-id': t.id, 'aria-current': t.active ? 'true' : false },
          el('span', { class: 'task-title' }, t.title),
          el('span', { class: `badge ${t.state}` }, t.stateLabel),
        ),
      ),
    ),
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
