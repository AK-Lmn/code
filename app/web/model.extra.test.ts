import { describe, expect, test } from 'bun:test'
import { approvalCards, argsSummary, changeSummaryCard, gitPanel, goalCard, plural, relativeTime, sidebarTasks, transcriptRows, truncate, undoCard } from './model.js'

describe('bug fixes from the restyle pass', () => {
  test('truncate to zero gives empty text; relativeTime reads now, minutes, hours, days', () => {
    expect(truncate('abc', 0)).toBe('')
    const now = 10 * 86_400_000
    expect([now, now - 2 * 60_000, now - 3_600_000, now - 3 * 86_400_000].map((t) => relativeTime(t, now))).toEqual(['now', '2m', '1h', '3d'])
    expect(relativeTime(undefined, now)).toBe('')
  })

  test('sidebarTasks carries a time label; approvals without a deadline are expired; null args do not throw', () => {
    expect(sidebarTasks([{ id: 'a', updatedAt: 1_000 }], null, 1_000 + 120_000)[0].time).toBe('2m')
    expect(approvalCards([{ id: 'p' }], 1)[0]).toMatchObject({ remainingMs: 0, expired: true })
    expect(argsSummary(null)).toBe('{}')
  })

  test('missing hash, missing change counts, and negative goal progress are clamped or defaulted', () => {
    expect(gitPanel({ commits: [{ subject: 's' }] }).commits[0].hash).toBe('')
    expect(changeSummaryCard({ task: 't', files: [{ path: 'a', added: 2 }], added: undefined })).toMatchObject({ stat: '+2 -0', removed: 0 })
    expect(goalCard({ text: 't', state: 'idle', budget: { budget: { ceiling: 4, used: -2 } } })?.budget.percent).toBe(0)
  })
})

describe('truncate and plural edges', () => {
  test('null and undefined become empty text, exact length is kept', () => {
    expect(truncate(null)).toBe('')
    expect(truncate('abcd', 4)).toBe('abcd')
    expect(truncate(12345, 3)).toBe('12…')
  })

  test('plural treats 0 and many as plural', () => {
    expect(plural(0, 'step')).toBe('0 steps')
    expect(plural(10, 'file')).toBe('10 files')
  })
})

describe('sidebarTasks edges', () => {
  test('unknown or missing state falls back to idle; missing updatedAt sorts last', () => {
    const rows = sidebarTasks([{ id: 'a', state: 'nope', updatedAt: 2 }, { id: 'b', title: 'no time' }, { id: 'c', updatedAt: '9' }])
    expect(rows.map((r) => r.id)).toEqual(['c', 'a', 'b'])
    expect(rows[1]).toMatchObject({ state: 'idle', stateLabel: 'Idle' })
  })

  test('title wins over goal text, and no active id means nothing is flagged', () => {
    const [row] = sidebarTasks([{ id: 'x', title: 'Real', goal: { text: 'Goal' } }], null)
    expect(row).toMatchObject({ title: 'Real', active: false })
  })

  test('long goal text used as title is cut to 60 characters', () => {
    expect(sidebarTasks([{ id: 'x', goal: { text: 'g'.repeat(90) } }])[0].title).toHaveLength(60)
  })
})

describe('transcriptRows edges', () => {
  test('no tool messages means no steps rows; a lone tool message is one step', () => {
    expect(transcriptRows([{ role: 'user', content: 'a' }]).map((r) => r.kind)).toEqual(['message'])
    expect(transcriptRows([{ role: 'tool', content: 'x' }])[0]).toMatchObject({ kind: 'steps', label: '1 step' })
  })

  test('missing content renders as empty text; tool previews are cut at 120', () => {
    const [msg] = transcriptRows([{ role: 'assistant' }])
    expect(msg).toMatchObject({ text: '', label: 'Assistant' })
    const [steps] = transcriptRows([{ role: 'tool', content: 'y'.repeat(200) }])
    expect(steps.items[0].preview).toHaveLength(120)
  })
})

describe('approvalCards and argsSummary edges', () => {
  test('a call with no name or args shows unknown tool and empty object summary', () => {
    const [card] = approvalCards([{ id: 'p', expiresAt: 5 }], 1)
    expect(card).toMatchObject({ tool: 'unknown', title: 'Approve unknown?', summary: '{}' })
  })

  test('expiry is inclusive at the boundary', () => {
    expect(approvalCards([{ id: 'p', expiresAt: 10 }], 10)[0]).toMatchObject({ remainingMs: 0, expired: true })
  })

  test('argv entries are stringified and a non-string path falls back to JSON', () => {
    expect(argsSummary({ argv: [1, 'two'] })).toBe('1 two')
    expect(argsSummary({ path: 7 })).toBe('{"path":7}')
  })
})

describe('change and undo edges', () => {
  test('missing file list is an empty card', () => {
    expect(changeSummaryCard({ task: 't', added: 0, removed: 0 })).toMatchObject({ files: [], empty: true, title: '0 files changed' })
  })

  test('refused undo without a reason gets an empty reason', () => {
    expect(undoCard({ status: 'refused' })).toMatchObject({ status: 'refused', reason: '', summary: null })
  })
})

describe('gitPanel edges', () => {
  test('missing commit list is empty; long subjects are cut to 100', () => {
    expect(gitPanel({ branch: 'b' }).commits).toEqual([])
    expect(gitPanel({ commits: [{ hash: 'abcdefgh', subject: 's'.repeat(150) }] }).commits[0].subject).toHaveLength(100)
  })

  test('status codes A, D and R get their labels', () => {
    const { changes } = gitPanel({ changes: ['A', 'D', 'R'].map((status) => ({ path: status, status })) })
    expect(changes.map((c) => c.label)).toEqual(['Added', 'Deleted', 'Renamed'])
  })
})

describe('goalCard edges', () => {
  test('no checklist gives zero totals; a missing budget reads as full', () => {
    const card = goalCard({ text: 't', state: 'idle' })
    expect(card?.progress).toEqual({ done: 0, total: 0, percent: 100 })
    expect(card?.budget).toMatchObject({ unit: 'steps', ceiling: 0, percent: 100 })
  })

  test('progress rounds to the nearest percent', () => {
    const items = [1, 2, 3].map((n) => ({ id: `${n}`, label: `${n}`, done: n === 1 }))
    expect(goalCard({ text: 't', state: 'idle', checklist: items })?.progress.percent).toBe(33)
  })

  test('overspent budget clamps percent and remaining', () => {
    expect(goalCard({ text: 't', state: 'idle', budget: { budget: { ceiling: 4, used: 8 } } })?.budget).toMatchObject({ percent: 100, remaining: 0 })
  })

  test('verify only offered while running; verifyArgv null without a verify command', () => {
    expect(goalCard({ text: 't', state: 'idle', checklist: [] })?.canRequestVerify).toBe(false)
    expect(goalCard({ text: 't', state: 'running' })?.verifyArgv).toBeNull()
  })

  test('verify detail is cut at 400 characters', () => {
    expect(goalCard({ text: 't', state: 'done', lastVerify: { passed: false, detail: 'e'.repeat(500) } })?.lastVerify?.detail).toHaveLength(400)
  })
})

describe('goalCard render-ready text', () => {
  test('missing text, state and budget never surface as the string "null" or "undefined"', () => {
    const card = goalCard({ text: null, state: null, checklist: [{ id: '1', label: null, done: false }], budget: { unit: null, budget: { ceiling: null, used: null } } })
    expect(card).toMatchObject({ text: '', stateLabel: '', statusLabel: '', tone: 'idle' })
    expect(card?.checklist[0].label).toBe('')
    expect(card?.budget).toMatchObject({ unit: 'steps', used: 0, ceiling: 0 })
    expect([card?.text, card?.stateLabel, card?.statusLabel, card?.meta, card?.budget.unit, card?.checklist[0].label].join('|')).not.toMatch(/null|undefined/)
  })

  test('status label reads Not started, Complete or the running label', () => {
    expect(goalCard({ text: 't', state: 'idle' })?.statusLabel).toBe('Not started')
    expect(goalCard({ text: 't', state: 'done' })?.statusLabel).toBe('Complete')
    expect(goalCard({ text: 't', state: 'running' })?.statusLabel).toBe('Working')
  })

  test('meta line joins steps, elapsed time and tokens, skipping any that are missing', () => {
    const items = [1, 2, 3, 4, 5].map((n) => ({ id: `${n}`, label: `${n}`, done: true }))
    expect(goalCard({ text: 't', state: 'done', checklist: items, elapsedMs: 125_000, tokens: 89_400 })?.meta).toBe('5/5 · 2m · 89K tokens')
    expect(goalCard({ text: 't', state: 'running', checklist: items.slice(0, 2) })?.meta).toBe('2/2')
    expect(goalCard({ text: 't', state: 'idle', tokens: 950 })?.meta).toBe('950 tokens')
    expect(goalCard({ text: 't', state: 'idle' })?.meta).toBe('')
  })

  test('an empty checklist leaves the total at zero for the panel hint', () => {
    expect(goalCard({ text: 't', state: 'idle' })?.progress.total).toBe(0)
    expect(goalCard({ text: 't', state: 'idle', checklist: [{ id: '1', label: 'a', done: false }] })?.progress.total).toBe(1)
  })
})
