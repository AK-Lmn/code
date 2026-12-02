// Static UI wiring for the agent shell: state, refresh cycle and event handlers.
// Rendering lives in panels.js, DOM helpers in dom.js, server calls in api.js, view models in model.js.
import { createTask, getChanges, listApprovals, listMessages, listTasks, sendMessage, undoTask } from './api.js'
import { $, describeError, setStatus } from './dom.js'
import { isEffort } from './effort.js'
import { createKeyScreen } from './key-screen.js'
import { bindModeControl } from './mode-control.js'
import { wireKeyboard } from './keyboard-wire.js'
import { mountGitPanel } from './git-panel-mount.js'
import {
  renderApprovals,
  renderChanges,
  renderGoal,
  renderTasks,
  renderTranscript,
  renderUndoResult,
} from './panels.js'

const REFRESH_MS = 3000
// Exchange the one-time launch token (URL fragment) for the HttpOnly session cookie, then drop it from the URL.
const launchToken = location.hash.slice(1)
if (launchToken !== '') {
  history.replaceState(null, '', location.pathname)
  await fetch('/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: launchToken }),
    credentials: 'same-origin',
  }).catch(() => null)
}
const fetchImpl = (url, init = {}) => fetch(url, { ...init, credentials: 'same-origin' })

const state = { tasks: [], activeId: null, busy: false, rerunRequested: false }
const refreshGit = mountGitPanel(fetchImpl)

async function refreshTasks() {
  state.tasks = await listTasks(fetchImpl)
  if (state.activeId && !state.tasks.some((t) => String(t.id) === state.activeId)) state.activeId = null
  renderTasks(state.tasks, state.activeId)
}

// Loads the active task's transcript, approvals, changes and goal in one pass.
async function refreshActive() {
  const task = state.tasks.find((t) => String(t.id) === state.activeId)
  $('active-title').textContent = task ? task.title || 'Untitled task' : 'No task selected'
  renderGoal(task?.goal)
  if (!state.activeId) {
    renderTranscript([], false)
    renderApprovals([])
    renderChanges(null)
    return
  }
  const id = state.activeId
  const [messages, pending, changes] = await Promise.all([
    listMessages(fetchImpl, id),
    listApprovals(fetchImpl, id),
    getChanges(fetchImpl, id),
  ])
  // The user selected another task while these requests were in flight: drop them, the rerun renders the new one.
  if (id !== state.activeId) return
  renderTranscript(messages, true)
  renderApprovals(pending)
  renderChanges(changes)
}

// A refresh that is requested while another one is in flight is queued and runs once the first finishes,
// so a task selected mid-refresh is rendered right away instead of on the next tick.
async function refreshAll() {
  if (state.busy) {
    state.rerunRequested = true
    return
  }
  state.busy = true
  try {
    await refreshGit()
    await refreshTasks()
    await refreshActive()
  } catch (err) {
    setStatus('composer-status', describeError(err))
  } finally {
    state.busy = false
    if (state.rerunRequested) {
      state.rerunRequested = false
      refreshAll()
    }
  }
}

function selectTask(id) {
  const next = id == null ? null : String(id)
  if (next !== state.activeId) renderUndoResult(null)
  state.activeId = next
}

// Ignores a submit while the previous one for the same form is still in flight, so a double Enter or
// double click cannot create the same task or message twice. The flag clears on failure too, so a retry works.
function singleFlight(handler) {
  let inFlight = false
  return async (event) => {
    event.preventDefault()
    if (inFlight) return
    inFlight = true
    try {
      await handler(event)
    } finally {
      inFlight = false
    }
  }
}

function wire() {
  $('task-list').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-id]')
    if (!button) return
    selectTask(button.getAttribute('data-id'))
    await refreshAll()
  })

  $('new-task-form').addEventListener('submit', singleFlight(async () => {
    const input = $('new-task-text')
    const text = input.value.trim()
    if (text === '') return
    try {
      const created = await createTask(fetchImpl, { text, mode: $('mode').value })
      input.value = ''
      selectTask(created.id)
      await refreshAll()
    } catch (err) {
      setStatus('sidebar-status', describeError(err))
    }
  }))

  $('composer').addEventListener('submit', singleFlight(async () => {
    const box = $('composer-text')
    const content = box.value.trim()
    if (content === '') return
    if (!state.activeId) {
      setStatus('composer-status', 'Start or pick a task first.')
      return
    }
    try {
      const effortValue = $('effort')?.value
      const effort = isEffort(effortValue) ? effortValue : undefined
      await sendMessage(fetchImpl, state.activeId, content, effort)
      box.value = ''
      setStatus('composer-status', '')
      await refreshAll()
    } catch (err) {
      setStatus('composer-status', describeError(err))
    }
  }))

  $('undo-button').addEventListener('click', async () => {
    if (!state.activeId) return
    const task = state.tasks.find((t) => t.id === state.activeId)
    const name = task?.title || 'this task'
    if (!window.confirm(`Undo all recorded changes for "${name}"?`)) return
    try {
      renderUndoResult(await undoTask(fetchImpl, state.activeId))
      await refreshAll()
    } catch (err) {
      setStatus('composer-status', describeError(err))
    }
  })
}

wire()
bindModeControl($('mode'))
wireKeyboard(document)
createKeyScreen(fetchImpl).refresh()
refreshAll()
setInterval(refreshAll, REFRESH_MS)
