import { describe, expect, test } from 'bun:test'
import {
  PREVIEW_MAX,
  approvalCards,
  argsSummary,
  changeSummaryCard,
  gitPanel,
  goalCard,
  plural,
  sidebarTasks,
  taskListKey,
  transcriptKey,
  transcriptRows,
  truncate,
  undoCard,
} from './model.js'

describe('truncate and plural', () => {
  test('cuts with an ellipsis only when longer than max', () => {
    expect(truncate('abc', 3)).toBe('abc')
    expect(truncate('abcd', 3)).toBe('ab…')
    expect(truncate(undefined)).toBe('')
    expect(truncate('x'.repeat(PREVIEW_MAX + 5))).toHaveLength(PREVIEW_MAX)
  })

  test('pluralizes by count', () => {
    expect(plural(1, 'file')).toBe('1 file')
    expect(plural(0, 'file')).toBe('0 files')
    expect(plural(2, 'step')).toBe('2 steps')
  })
})

describe('sidebarTasks', () => {
  test('sorts newest first, flags the active task, and labels state', () => {
    const rows = sidebarTasks(
      [
        { id: 'a', title: 'Old', state: 'done', updatedAt: 1 },
        { id: 'b', state: 'running', updatedAt: 5, goal: { text: 'From goal' } },
        { id: 'c', title: 'Bad state', state: 'weird', updatedAt: 3 },
      ],
      'c',
    )
    expect(rows.map((r) => r.id)).toEqual(['b', 'c', 'a'])
    expect(rows[0]).toMatchObject({ title: 'From goal', state: 'running', stateLabel: 'Running', active: false })
    expect(rows[1]).toMatchObject({ state: 'idle', stateLabel: 'Idle', active: true })
    expect(rows[2]).toMatchObject({ title: 'Old', stateLabel: 'Done' })
  })

  test('falls back to Untitled and tolerates no input', () => {
    expect(sidebarTasks([{ id: 'x' }])[0].title).toBe('Untitled task')
    expect(sidebarTasks()).toEqual([])
  })

  test('truncates very long titles', () => {
    const [row] = sidebarTasks([{ id: 'x', title: 't'.repeat(200) }])
    expect(row.title).toHaveLength(60)
  })
})

describe('transcriptRows', () => {
  test('groups consecutive tool messages into one steps row', () => {
    const rows = transcriptRows([
      { role: 'user', content: 'hi' },
      { role: 'tool', content: 'one' },
      { role: 'tool', content: 'two' },
      { role: 'assistant', content: 'done' },
      { role: 'tool', content: 'three' },
    ])
    expect(rows.map((r) => r.kind)).toEqual(['message', 'steps', 'message', 'steps'])
    expect(rows[1]).toMatchObject({ label: '2 steps' })
    expect(rows[1].items.map((i: { text: string }) => i.text)).toEqual(['one', 'two'])
    expect(rows[2]).toMatchObject({ role: 'assistant', label: 'Assistant', text: 'done' })
    expect(rows[3]).toMatchObject({ label: '1 step' })
  })

  test('labels roles and keeps unknown roles as-is', () => {
    const rows = transcriptRows([
      { role: 'user', content: 'a' },
      { role: 'system' as 'user', content: 'b' },
    ])
    expect(rows[0]).toMatchObject({ label: 'You', text: 'a' })
    expect(rows[1]).toMatchObject({ label: 'system' })
  })

  test('returns text as data, with no markup interpretation', () => {
    const [row] = transcriptRows([{ role: 'assistant', content: '<img src=x onerror=alert(1)>' }])
    expect(row.text).toBe('<img src=x onerror=alert(1)>')
  })

  test('empty input gives no rows', () => expect(transcriptRows()).toEqual([]))
})

describe('approvalCards', () => {
  test('shows tool, title, summary and time left', () => {
    const now = 1_000
    const [card] = approvalCards(
      [{ id: 'ap1', call: { id: 'c1', name: 'run_command', args: { argv: ['bun', 'test'] } }, expiresAt: 4_000 }],
      now,
    )
    expect(card).toEqual({
      id: 'ap1',
      tool: 'run_command',
      title: 'Approve run_command?',
      summary: 'bun test',
      remainingMs: 3_000,
      expired: false,
    })
  })

  test('marks expired approvals and never shows negative time', () => {
    const [card] = approvalCards([{ id: 'ap2', call: { id: 'c', name: 'write_file', args: { path: 'a.txt' } }, expiresAt: 500 }], 1_000)
    expect(card).toMatchObject({ summary: 'a.txt', remainingMs: 0, expired: true })
  })

  test('summarizes arguments by known keys, then JSON', () => {
    expect(argsSummary({ url: 'https://example.com' })).toBe('https://example.com')
    expect(argsSummary({ path: 'p', argv: ['x'] })).toBe('p')
    expect(argsSummary({ n: 1 })).toBe('{"n":1}')
    expect(argsSummary({ big: 'z'.repeat(1000) })).toHaveLength(400)
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(argsSummary(cyclic)).toBe('[unserializable arguments]')
  })

  test('no pending approvals gives an empty list', () => expect(approvalCards([], 0)).toEqual([]))
})

describe('changeSummaryCard and undoCard', () => {
  const summary = {
    task: 't1',
    files: [
      { path: 'a.ts', added: 3, removed: 1 },
      { path: 'b.ts', added: 0, removed: 2 },
    ],
    added: 3,
    removed: 3,
  }

  test('formats file stats and totals', () => {
    const card = changeSummaryCard(summary)
    expect(card).toMatchObject({ task: 't1', stat: '+3 -3', title: '2 files changed', empty: false })
    expect(card?.files[0]).toEqual({ path: 'a.ts', added: 3, removed: 1, stat: '+3 -1' })
  })

  test('an empty summary is marked empty', () => {
    const card = changeSummaryCard({ task: 't2', files: [], added: 0, removed: 0 })
    expect(card).toMatchObject({ empty: true, title: '0 files changed' })
  })

  test('undone and refused results map to titled cards', () => {
    expect(undoCard({ status: 'undone', summary })).toMatchObject({ status: 'undone', title: 'Changes undone', reason: null })
    expect(undoCard({ status: 'refused', reason: 'b.ts changed', summary })).toMatchObject({
      status: 'refused',
      title: 'Undo refused',
      reason: 'b.ts changed',
    })
  })

  test('null input gives null', () => {
    expect(changeSummaryCard(null)).toBeNull()
    expect(undoCard(undefined)).toBeNull()
  })
})


describe('gitPanel', () => {
  test('clean tree and short commit hashes', () => {
    const panel = gitPanel({ branch: 'main', changes: [], commits: [{ hash: 'abcdef1234', subject: 'feat: x' }] })
    expect(panel).toMatchObject({ branch: 'main', clean: true, title: 'Working tree clean' })
    expect(panel.commits).toEqual([{ hash: 'abcdef1', subject: 'feat: x' }])
  })

  test('labels changes by status code', () => {
    const panel = gitPanel({
      branch: 'feat',
      changes: [
        { path: 'a', status: 'M' },
        { path: 'b', status: '??' },
        { path: 'c', status: 'Z' },
      ],
    })
    expect(panel.clean).toBe(false)
    expect(panel.title).toBe('3 changes')
    expect(panel.changes.map((c) => c.label)).toEqual(['Modified', 'Untracked', 'Z'])
  })

  test('missing branch reads as detached', () => {
    expect(gitPanel({}).branch).toBe('detached')
  })
})

describe('goalCard', () => {
  const base = {
    text: 'Ship the view-model',
    checklist: [
      { id: 'a', label: 'Model', done: true },
      { id: 'b', label: 'Tests', done: false },
    ],
    verify: ['bun', 'test'],
    budget: { unit: 'steps' as const, budget: { ceiling: 10, used: 4 } },
    state: 'running' as const,
    lastVerify: null,
  }

  test('progress, budget and verify availability while running', () => {
    const card = goalCard(base)
    expect(card).toMatchObject({
      text: 'Ship the view-model',
      stateLabel: 'Working',
      tone: 'busy',
      terminal: false,
      canRequestVerify: false,
      verifyArgv: ['bun', 'test'],
      progress: { done: 1, total: 2, percent: 50 },
      budget: { unit: 'steps', used: 4, ceiling: 10, remaining: 6, percent: 40 },
    })
  })

  test('verify is offered only when running and every item is ticked', () => {
    const ticked = goalCard({ ...base, checklist: base.checklist.map((i) => ({ ...i, done: true })) })
    expect(ticked?.canRequestVerify).toBe(true)
    expect(goalCard({ ...base, state: 'verifying' })?.canRequestVerify).toBe(false)
  })

  test('a checklist-free goal is fully progressed', () => {
    expect(goalCard({ ...base, checklist: [] })?.progress).toEqual({ done: 0, total: 0, percent: 100 })
  })

  test('last verify result maps to a label and detail', () => {
    const failed = goalCard({ ...base, lastVerify: { passed: false, detail: 'exit 1' } })
    expect(failed?.lastVerify).toEqual({ passed: false, label: 'Verify failed', detail: 'exit 1' })
    expect(goalCard({ ...base, lastVerify: { passed: true } })?.lastVerify).toMatchObject({ label: 'Verify passed', detail: '' })
  })

  test('terminal states are flagged with their tone', () => {
    expect(goalCard({ ...base, state: 'done' })).toMatchObject({ terminal: true, tone: 'ok', stateLabel: 'Done' })
    expect(goalCard({ ...base, state: 'stopped-budget' })).toMatchObject({ terminal: true, tone: 'stopped' })
    expect(goalCard({ ...base, state: 'stopped-user' })).toMatchObject({ terminal: true, stateLabel: 'Stopped by you' })
    expect(goalCard({ ...base, state: 'idle' })).toMatchObject({ terminal: false, tone: 'idle', stateLabel: 'Not started' })
  })

  test('budget at ceiling is capped and remaining never goes negative', () => {
    const card = goalCard({ ...base, budget: { unit: 'tokens', budget: { ceiling: 5, used: 9 } } })
    expect(card?.budget).toEqual({ unit: 'tokens', used: 9, ceiling: 5, remaining: 0, percent: 100 })
  })

  test('verify argv is copied, not shared with the input', () => {
    const card = goalCard(base)
    ;(card?.verifyArgv as string[]).push('extra')
    expect(base.verify).toEqual(['bun', 'test'])
  })

  test('no goal gives null', () => {
    expect(goalCard(null)).toBeNull()
  })
})

describe('render signatures (skip re-rendering unchanged lists)', () => {
  const tasks = [
    { id: 't1', title: 'First', state: 'idle', updatedAt: 1 },
    { id: 't2', title: 'Second', state: 'running', updatedAt: 2 },
  ]

  test('taskListKey is identical for unchanged input and changes on any visible change', () => {
    const base = taskListKey(tasks, 't1')
    expect(taskListKey(structuredClone(tasks), 't1')).toBe(base)
    expect(taskListKey(tasks, 't2')).not.toBe(base)
    expect(taskListKey([{ ...tasks[0], state: 'done' }, tasks[1]], 't1')).not.toBe(base)
    expect(taskListKey([{ ...tasks[0], title: 'Renamed' }, tasks[1]], 't1')).not.toBe(base)
    expect(taskListKey([tasks[0]], 't1')).not.toBe(base)
  })

  test('transcriptKey is stable for unchanged messages and changes when a message is added or edited', () => {
    const messages = [
      { role: 'user', content: 'hi' },
      { role: 'tool', content: 'ran ls' },
      { role: 'assistant', content: 'done' },
    ]
    const base = transcriptKey(messages)
    expect(transcriptKey(structuredClone(messages))).toBe(base)
    expect(transcriptKey([...messages, { role: 'assistant', content: 'more' }])).not.toBe(base)
    expect(transcriptKey([messages[0], messages[1], { role: 'assistant', content: 'done!' }])).not.toBe(base)
    expect(transcriptKey([])).not.toBe(base)
  })
})
