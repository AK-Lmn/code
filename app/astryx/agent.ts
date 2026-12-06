// @ts-nocheck
// Data layer for the Astryx UI: one hook that polls the same API the vanilla UI used (api.js, model.js,
// git-panel-view.js) and exposes state plus actions. No rendering here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { autopilotState, call, createTask, describeTurnError, getChanges, listApprovals, listMessages, listTasks, lostServer, lostServerMessage, resetModes, sendMessage, setTaskMode, stopTask, undoTask } from '../web/api.js'
import { approvalCards, changeSummaryCard, goalCard, sidebarTasks, transcriptRows, undoCard } from '../web/model.js'
import { groupSteps } from '../web/step-groups.js'
import { buildGitPanelView } from '../web/git-panel-view.js'
import { DEMO_ACTIVE_ID, DEMO_BRANCH_CHIP, DEMO_CHANGES, DEMO_COMPOSER, DEMO_DOC, DEMO_GIT, DEMO_MESSAGES, demoTasks } from '../web/demo.js'
import { describeError } from '../web/dom.js'
import { startNewTask } from '../web/task-start.js'

const REFRESH_MS = 3000
export const DEMO = new URLSearchParams(location.search).get('demo') === '1'

const fetchImpl = (url, init = {}) => fetch(url, { ...init, credentials: 'same-origin' })

// The Mac app opens the approvals page in the default browser when asked. This page never sees that link (ADR-105).
const nativeApprovals = (window as any).webkit?.messageHandlers?.openApprovals
export const openApprovals = nativeApprovals ? () => nativeApprovals.postMessage('') : null

// Exchange the one-time launch token (URL fragment) for the HttpOnly session cookie, then drop it from the URL.
export async function exchangeLaunchToken() {
  const token = location.hash.slice(1)
  if (DEMO || token === '') return
  history.replaceState(null, '', location.pathname)
  await fetch('/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
    credentials: 'same-origin',
  }).catch(() => null)
}

// Preview document for a real task: its latest assistant reply.
function docFromMessages(task, messages) {
  const last = [...(messages ?? [])].reverse().find((m) => m.role === 'assistant' && String(m.content ?? '').trim() !== '')
  if (!last) return null
  const title = task?.title || 'Reply'
  return { title, sub: 'Document · Latest reply', markdown: `# ${title}\n\n${String(last.content)}` }
}

function demoMarkdown(doc) {
  const out = []
  for (const b of doc.blocks) {
    if (b.type === 'h1') out.push(`# ${b.text}`)
    else if (b.type === 'h2') out.push(`## ${b.text}`)
    else if (b.type === 'p') out.push(b.text)
    else if (b.type === 'ul') out.push(b.items.map((i) => `- ${i}`).join('\n'))
    else if (b.type === 'ol') out.push(b.items.map((i, n) => `${n + 1}. ${i}`).join('\n'))
  }
  return out.join('\n\n')
}

export function useAgent() {
  const [tasks, setTasks] = useState([])
  const [activeId, setActiveId] = useState(DEMO ? DEMO_ACTIVE_ID : null)
  const [messages, setMessages] = useState([])
  const [pending, setPending] = useState([])
  const [changes, setChanges] = useState(null)
  const [git, setGit] = useState(null)
  const [undo, setUndo] = useState(null)
  const [status, setStatus] = useState({ project: '', model: '', hasKey: true })
  const [notice, setNotice] = useState('')
  // Set while the server this page belongs to is gone. Nothing on screen about modes or running work holds then.
  const [lost, setLost] = useState('')
  const [retry, setRetry] = useState({})
  const [running, setRunning] = useState(false)
  // The mode for the next new task. A task that exists shows the mode the server holds for it.
  const [newMode, setNewMode] = useState(DEMO ? DEMO_COMPOSER.mode : 'ask')
  // Set while an Autopilot pick waits for its confirmation on the approvals page: { id } of the task, or null for a new one.
  const [confirming, setConfirming] = useState(null)
  const confirmRef = useRef(null)
  confirmRef.current = confirming
  const [effort, setEffort] = useState(DEMO ? DEMO_COMPOSER.effortValue : 'medium')
  const activeRef = useRef(activeId)
  activeRef.current = activeId
  const busy = useRef(false)
  const again = useRef(false)
  // Last serialized value per polled slice; a setter only runs when the data actually changed.
  const lastRef = useRef({})
  // Coarse clock so relative times ("3 min ago") and approval expiry refresh without a per-poll re-render.
  const [clock, setClock] = useState(0)
  const commit = useCallback((key, value, setter) => {
    const json = JSON.stringify(value)
    if (lastRef.current[key] === json) return
    lastRef.current[key] = json
    setter(value)
  }, [])

  const refresh = useCallback(async () => {
    if (DEMO) {
      setTasks(demoTasks())
      const active = activeRef.current === DEMO_ACTIVE_ID
      setMessages(active ? DEMO_MESSAGES[DEMO_ACTIVE_ID] : [])
      setChanges(active ? DEMO_CHANGES : null)
      setGit(buildGitPanelView({ ok: true, branch: DEMO_GIT.branch, files: DEMO_GIT.changes.map((c) => { const f = DEMO_CHANGES.files.find((x) => x.path === c.path); return { path: c.path, status: 'modified', added: f?.added, deleted: f?.removed } }), totals: { added: DEMO_CHANGES.added, deleted: DEMO_CHANGES.removed } }))
      return
    }
    if (busy.current) {
      again.current = true
      return
    }
    busy.current = true
    try {
      const waiting = confirmRef.current
      if (waiting) {
        const now = await autopilotState(fetchImpl)
        if (now !== 'pending' && confirmRef.current === waiting) {
          confirmRef.current = null
          setConfirming(null)
          if (now !== 'on') setNotice('Autopilot was not turned on.')
          else if (waiting.id) await setTaskMode(fetchImpl, waiting.id, 'autopilot')
          else setNewMode('autopilot')
        }
      }
      const gitRes = await call(fetchImpl, '/api/git')
      commit('git', buildGitPanelView(gitRes.ok ? gitRes.body : { ok: false, reason: gitRes.body?.error }), setGit)
      const list = await listTasks(fetchImpl)
      setLost('')
      let id = activeRef.current
      if (id && !list.some((t) => String(t.id) === id)) {
        id = null
        setActiveId(null)
      }
      if (!id) {
        commit('tasks', list, setTasks)
        commit('messages', [], setMessages)
        commit('pending', [], setPending)
        commit('changes', null, setChanges)
        return
      }
      const [m, p, c] = await Promise.all([listMessages(fetchImpl, id), listApprovals(fetchImpl, id), getChanges(fetchImpl, id)])
      if (id !== activeRef.current) return
      // All in one render. A task that stops "working" before its reply is drawn shrinks the transcript and grows it
      // again before the scroll event arrives, which ChatLayout takes for the reader scrolling up.
      commit('tasks', list, setTasks)
      commit('messages', m, setMessages)
      commit('pending', p, setPending)
      commit('changes', c, setChanges)
    } catch (err) {
      if (!lostServer(err)) return setNotice(describeError(err))
      setLost(lostServerMessage(err, !!openApprovals))
      setNewMode('ask')
      confirmRef.current = null
      setConfirming(null)
    } finally {
      busy.current = false
      if (again.current) {
        again.current = false
        refresh()
      }
    }
  }, [])

  useEffect(() => {
    if (DEMO) {
      refresh()
      return undefined
    }
    // A failure here shows on the refresh that follows, with the mode the server really holds.
    resetModes(fetchImpl).catch(() => null).then(refresh)
    ;(async () => {
      try {
        const r = await call(fetchImpl, '/api/status')
        if (r?.ok) setStatus({ project: String(r.body?.project ?? ''), model: String(r.body?.model ?? ''), hasKey: r.body?.hasKey !== false })
      } catch {
        /* keep defaults */
      }
    })()
    // Poll only while the page is visible; catch up once when it becomes visible again.
    const tick = () => {
      if (!document.hidden) refresh()
    }
    const onVisible = () => {
      if (!document.hidden) refresh()
    }
    const t = setInterval(tick, REFRESH_MS)
    const c = setInterval(() => setClock((n) => n + 1), 60000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(t)
      clearInterval(c)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  // The composer's model label. Read again whenever the person changes the provider or the model.
  const refreshStatus = useCallback(async () => {
    if (DEMO) return
    try {
      const r = await call(fetchImpl, '/api/status')
      if (r?.ok) setStatus((s) => ({ ...s, project: String(r.body?.project ?? ''), model: String(r.body?.model ?? '') }))
    } catch {
      /* the label stays as it was */
    }
  }, [])

  // Co-pilot applies at once, to a running turn too. Autopilot waits for one confirmation per launch (ADR-126).
  const setMode = useCallback(
    async (value) => {
      const id = activeRef.current
      if (DEMO) return setNewMode(value)
      try {
        setNotice('')
        confirmRef.current = null
        setConfirming(null)
        if (value === 'autopilot' && (await autopilotState(fetchImpl, { request: true })) !== 'on') {
          confirmRef.current = { id }
          setConfirming(confirmRef.current)
          openApprovals?.()
          return
        }
        if (!id) return setNewMode(value)
        await setTaskMode(fetchImpl, id, value)
        await refresh()
      } catch (err) {
        setNotice(describeError(err))
      }
    },
    [refresh],
  )

  const select = useCallback(
    (id) => {
      setActiveId(id == null ? null : String(id))
      setUndo(null)
      activeRef.current = id == null ? null : String(id)
      refresh()
    },
    [refresh],
  )

  const startTask = useCallback(
    (text) =>
      DEMO
        ? Promise.resolve(false)
        : startNewTask(text, {
            // Autopilot is picked per task, never carried to the next one.
            create: (goal) => createTask(fetchImpl, { text: goal, mode: newMode }).then((t) => (setNewMode('ask'), t)),
            select,
            // The poll that follows shows the task as working without waiting for the next tick.
            deliver: (id, goal) => (setTimeout(refresh, 300), sendMessage(fetchImpl, id, goal)),
            onNotice: setNotice,
            onRunning: setRunning,
            onDone: refresh,
            onFailed: (text, id) => setRetry((r) => ({ ...r, [String(id)]: text })),
          }),
    [newMode, refresh, select],
  )

  const send = useCallback(
    async (content) => {
      const text = content.trim()
      if (text === '' || DEMO) return false
      if (!activeRef.current) {
        return startTask(text)
      }
      const id = activeRef.current
      setRunning(true)
      try {
        setNotice('')
        // "Changes undone" is about the turns before this one.
        setUndo(null)
        setTimeout(refresh, 300)
        await sendMessage(fetchImpl, id, text, effort)
        await refresh()
        return true
      } catch (err) {
        // A browser gives up on a request that stays quiet for minutes while a long run goes on. If the server says
        // the task is still working, the message was delivered: do not offer to send it again.
        if (err?.name !== 'ApiError' && (await listTasks(fetchImpl).catch(() => [])).some((t) => t.id === id && t.canStop)) {
          return true
        }
        // A lost server has its own line in the composer; the refresh below draws it.
        if (lostServer(err)) refresh()
        else setNotice(describeTurnError(err))
        // Hand the text back to this task's composer, even if the person has moved to another task meanwhile.
        setRetry((r) => ({ ...r, [id]: text }))
        return false
      } finally {
        setRunning(false)
      }
    },
    [effort, refresh, startTask],
  )

  const undoAll = useCallback(async () => {
    if (!activeRef.current || DEMO) return
    try {
      setUndo(undoCard(await undoTask(fetchImpl, activeRef.current)))
      await refresh()
    } catch (err) {
      setNotice(describeError(err))
    }
  }, [refresh])

  const stop = useCallback(async () => {
    if (!activeRef.current || DEMO) return
    try {
      await stopTask(fetchImpl, activeRef.current)
      await refresh()
    } catch (err) {
      setNotice(describeError(err))
    }
  }, [refresh])

  const clearNotice = useCallback(() => setNotice(''), [])
  const clearRetry = useCallback((id) => setRetry((r) => { const { [id]: _gone, ...rest } = r; return rest }), [])
  const active = useMemo(() => tasks.find((t) => String(t.id) === activeId) ?? null, [tasks, activeId])
  const mode = lost ? 'ask' : activeId ? (active?.mode ?? 'ask') : newMode
  const sidebar = useMemo(() => sidebarTasks(tasks, activeId), [tasks, activeId, clock])
  const rows = useMemo(() => groupSteps(transcriptRows(messages)), [messages])
  const approvals = useMemo(() => approvalCards(pending, Date.now()), [pending, clock])
  const changesCard = useMemo(() => changeSummaryCard(changes), [changes])
  const goal = useMemo(() => goalCard(active?.goal, active?.state), [active?.goal, active?.state])
  const doc = useMemo(
    () => (DEMO ? (activeId === DEMO_ACTIVE_ID ? { title: DEMO_DOC.title, sub: DEMO_DOC.sub, markdown: demoMarkdown(DEMO_DOC) } : null) : docFromMessages(active, messages)),
    [activeId, active, messages],
  )
  const branch = DEMO ? DEMO_BRANCH_CHIP : git?.branchLabel ?? ''
  const modelLabel = DEMO ? DEMO_COMPOSER.modelLabel : status.model
  // Memoized so consumers get the same object between unchanged renders. App.tsx assigns agent.onUndo on it;
  // that mutation is harmless because App re-assigns it on every render.
  return useMemo(
    () => ({
      demo: DEMO,
      tasks: sidebar,
      rawTasks: tasks,
      active,
      activeId,
      rows,
      approvals,
      changes: changesCard,
      goal,
      git,
      undo,
      doc,
      status,
      notice: lost || notice,
      lost: lost !== '',
      retry,
      clearRetry,
      running,
      mode,
      setMode,
      confirming: confirming !== null,
      refreshStatus,
      effort,
      setEffort,
      branch,
      modelLabel,
      select,
      startTask,
      send,
      undoAll,
      stop,
      clearNotice,
    }),
    [sidebar, tasks, active, activeId, rows, approvals, changesCard, goal, git, undo, doc, status, notice, lost, retry, clearRetry, running, mode, confirming, setMode, refreshStatus, effort, branch, modelLabel, select, startTask, send, undoAll, stop, clearNotice],
  )
}
