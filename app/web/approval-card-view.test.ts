import { describe, expect, test } from 'bun:test'
import { approvalCardView, diffRows, truncationNote } from './approval-card-view.js'

describe('diffRows', () => {
  test('maps kinds to signs and keeps the text', () => {
    expect(
      diffRows({
        lines: [
          { kind: 'remove', text: 'old' },
          { kind: 'add', text: 'new' },
          { kind: 'note', text: '[output truncated: 9 bytes dropped]' },
        ],
      }),
    ).toEqual([
      { kind: 'remove', sign: '-', text: 'old' },
      { kind: 'add', sign: '+', text: 'new' },
      { kind: 'note', sign: '', text: '[output truncated: 9 bytes dropped]' },
    ])
  })

  test('an unknown kind becomes a note', () => {
    expect(diffRows({ lines: [{ kind: 'context', text: 'x' }] })).toEqual([{ kind: 'note', sign: '', text: 'x' }])
  })

  test('missing or malformed diffs give no rows', () => {
    expect(diffRows(null)).toEqual([])
    expect(diffRows({})).toEqual([])
    expect(diffRows({ lines: 'nope' })).toEqual([])
    expect(diffRows({ lines: [null] })).toEqual([{ kind: 'note', sign: '', text: '' }])
  })
})

describe('truncationNote', () => {
  test('is empty unless the diff was cut', () => {
    expect(truncationNote({ truncated: false, droppedBytes: 0 })).toBe('')
    expect(truncationNote(undefined)).toBe('')
  })

  test('reports the dropped byte count', () => {
    expect(truncationNote({ truncated: true, droppedBytes: 42 })).toBe('Diff cut: 42 bytes not shown')
    expect(truncationNote({ truncated: true, droppedBytes: 'x' })).toBe('Diff cut: 0 bytes not shown')
  })
})

describe('approvalCardView', () => {
  test('a run_command card exposes argv and cwd as text', () => {
    const view = approvalCardView({
      tool: 'run_command',
      known: true,
      cls: 'shell',
      title: 'Approve run_command?',
      argv: ['bun', 'test'],
      cwd: '/proj',
      path: null,
      fields: [],
      diff: null,
    })
    expect(view).toEqual({
      title: 'Approve run_command?',
      tool: 'run_command',
      warning: '',
      cls: 'shell',
      cwd: '/proj',
      path: null,
      argv: ['bun', 'test'],
      fields: [],
      diff: null,
    })
  })

  test('a write card exposes the path and a diff with rows and an empty flag', () => {
    const view = approvalCardView({
      tool: 'write_file',
      known: true,
      cls: 'write',
      path: 'a.txt',
      diff: { lines: [{ kind: 'add', text: 'hi' }], truncated: true, droppedBytes: 5 },
    })
    expect(view.path).toBe('a.txt')
    expect(view.cwd).toBeNull()
    expect(view.argv).toBeNull()
    expect(view.diff).toEqual({
      rows: [{ kind: 'add', sign: '+', text: 'hi' }],
      note: 'Diff cut: 5 bytes not shown',
      empty: false,
    })
  })

  test('an empty diff is flagged empty', () => {
    const view = approvalCardView({ tool: 'edit_file', known: true, diff: { lines: [], truncated: false, droppedBytes: 0 } })
    expect(view.diff).toEqual({ rows: [], note: '', empty: true })
  })

  test('an unknown tool carries a warning and generic fields', () => {
    const view = approvalCardView({
      tool: 'mystery',
      known: false,
      fields: [{ label: 'k', value: 'v', truncated: false }, null],
    })
    expect(view.warning).toContain('Unknown tool')
    expect(view.fields).toEqual([
      { label: 'k', value: 'v' },
      { label: '', value: '' },
    ])
    expect(view.cls).toBe('')
  })

  test('missing input gives a safe default view', () => {
    const view = approvalCardView()
    expect(view.tool).toBe('unknown')
    expect(view.title).toBe('Approve unknown?')
    expect(view.warning).toContain('Unknown tool')
    expect(view.argv).toBeNull()
    expect(view.diff).toBeNull()
    expect(approvalCardView(null).tool).toBe('unknown')
  })

  test('every text field is a plain string, never markup', () => {
    const view = approvalCardView({
      tool: '<img src=x onerror=alert(1)>',
      known: true,
      cwd: 42,
      argv: [{ toString: () => '<b>x</b>' }, 7],
      fields: [{ label: '<i>', value: '<script>' }],
    })
    expect(view.tool).toBe('<img src=x onerror=alert(1)>')
    expect(view.cwd).toBe('42')
    expect(view.argv).toEqual(['<b>x</b>', '7'])
    expect(view.fields).toEqual([{ label: '<i>', value: '<script>' }])
    expect(typeof view.title).toBe('string')
  })
})
