// @ts-nocheck
// Data layer for the Astryx UI: one hook that polls the same API the vanilla UI used (api.js, model.js,
// git-panel-view.js) and exposes state plus actions. No rendering here.
import { useCallback, useEffect, useRef, useState } from 'react'
import { call, createTask, describeTurnError, getChanges, listApprovals, listMessages, listTasks, sendMessage, undoTask } from '../web/api.js'
import { approvalCards, changeSummaryCard, goalCard, sidebarTasks, transcriptRows, undoCard } from '../web/model.js'
import { groupSteps } from '../web/step-groups.js'
import { buildGitPanelView } from '../web/git-panel-view.js'
import { DEMO_ACTIVE_ID, DEMO_BRANCH_CHIP, DEMO_CHANGES, DEMO_COMPOSER, DEMO_DOC, DEMO_GIT, DEMO_MESSAGES, demoTasks } from '../web/demo.js'
import { describeError } from '../web/dom.js'

const REFRESH_MS = 3000
export const DEMO = new URLSearchParams(location.search).get('demo') === '1'

const fetchImpl = (url, init = {}) => fetch(url, { ...init, credentials: 'same-origin' })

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
  const [running, setRunning] = useState(false)
  const [mode, setMode] = useState(DEMO ? DEMO_COMPOSER.mode : 'plan')
  const [effort, setEffort] = useState(DEMO ? DEMO_COMPOSER.effortValue : 'medium')
  const activeRef = useRef(activeId)
  activeRef.current = activeId
  const busy = useRef(false)
  const again = useRef(false)

  const refresh = useCallback(async () => {
    if (DEMO) {
      setTasks(demoTasks())
      const active = activeRef.current === DEMO_ACTIVE_ID
      setMessages(active ? DEMO_MESSAGES[DEMO_ACTIVE_ID] : [])
      setChanges(active ? DEMO_CHANGES : null)
      setGit(buildGitPanelView({ ok: true, branch: DEMO_BRANCH_CHIP, files: DEMO_GIT.changes.map((c) => { const f = DEMO_CHANGES.files.find((x) => x.path === c.path); return { path: c.path, status: 'modified', added: f?.added, deleted: f?.removed } }), totals: { added: DEMO_CHANGES.added, deleted: DEMO_CHANGES.removed } }))
      return
    }
    if (busy.current) {
      again.current = true
      return
    }
    busy.current = true
    setRunning(true)
    try {
      const gitRes = await call(fetchImpl, '/api/git')
      setGit(buildGitPanelView(gitRes.ok ? gitRes.body : { ok: false, reason: gitRes.body?.error }))
      const list = await listTasks(fetchImpl)
      setTasks(list)
      let id = activeRef.current
      if (id && !list.some((t) => String(t.id) === id)) {
        id = null
        setActiveId(null)
      }
      if (!id) {
        setMessages([])
        setPending([])
        setChanges(null)
        return
      }
      const [m, p, c] = await Promise.all([listMessages(fetchImpl, id), listApprovals(fetchImpl, id), getChanges(fetchImpl, id)])
      if (id !== activeRef.current) return
      setMessages(m)
      setPending(p)
      setChanges(c)
    } catch (err) {
      setNotice(describeError(err))
    } finally {
      busy.current = false
      setRunning(false)
      if (again.current) {
        again.current = false
        refresh()
      }
    }
  }, [])

  useEffect(() => {
    refresh()
    if (DEMO) return undefined
    ;(async () => {
      try {
        const r = await call(fetchImpl, '/api/status')
        if (r?.ok) setStatus({ project: String(r.body?.project ?? ''), model: String(r.body?.model ?? ''), hasKey: r.body?.hasKey !== false })
      } catch {
        /* keep defaults */
      }
    })()
    const t = setInterval(refresh, REFRESH_MS)
    return () => clearInterval(t)
  }, [refresh])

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
    async (text) => {
      const goal = text.trim()
      if (goal === '' || DEMO) return
      try {
        const created = await createTask(fetchImpl, { text: goal, mode })
        select(created.id)
        try {
          await sendMessage(fetchImpl, String(created.id), goal)
        } catch (err) {
          setNotice(describeTurnError(err))
        }
        await refresh()
      } catch (err) {
        setNotice(describeError(err))
      }
    },
    [mode, refresh, select],
  )

  const send = useCallback(
    async (content) => {
      const text = content.trim()
      if (text === '' || DEMO) return false
      if (!activeRef.current) {
        await startTask(text)
        return true
      }
      try {
        setNotice('')
        await sendMessage(fetchImpl, activeRef.current, text, effort)
        await refresh()
        return true
      } catch (err) {
        setNotice(describeTurnError(err))
        return false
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

  const active = tasks.find((t) => String(t.id) === activeId) ?? null
  const rows = groupSteps(transcriptRows(messages))
  const doc = DEMO ? (activeId === DEMO_ACTIVE_ID ? { title: DEMO_DOC.title, sub: DEMO_DOC.sub, markdown: demoMarkdown(DEMO_DOC) } : null) : docFromMessages(active, messages)
  return {
    demo: DEMO,
    tasks: sidebarTasks(tasks, activeId),
    rawTasks: tasks,
    active,
    activeId,
    rows,
    approvals: approvalCards(pending, Date.now()),
    changes: changeSummaryCard(changes),
    goal: goalCard(active?.goal, active?.state),
    git,
    undo,
    doc,
    status,
    notice,
    running,
    mode,
    setMode,
    effort,
    setEffort,
    branch: DEMO ? DEMO_BRANCH_CHIP : git?.branchLabel ?? '',
    modelLabel: DEMO ? DEMO_COMPOSER.modelLabel : status.model,
    select,
    startTask,
    send,
    undoAll,
    clearNotice: () => setNotice(''),
  }
}
