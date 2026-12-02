import { describe, expect, test } from 'bun:test'
import {
  BINARY_TEXT,
  CLEAN_TEXT,
  DETACHED_TEXT,
  GIT_PANEL_TITLE,
  buildGitPanelView,
  fileRow,
  statsText,
  statusLabel,
  syncText,
} from './git-panel-view.js'

const clean = { ok: true, branch: 'main', ahead: 0, behind: 0, files: [], totals: { files: 0, added: 0, deleted: 0 }, commitDraft: '', sensitive: [] }

describe('statusLabel and statsText', () => {
  test('known codes get a readable label, unknown codes are shown as given', () => {
    expect(statusLabel('type changed')).toBe('Type changed')
    expect(statusLabel('untracked')).toBe('Untracked')
    expect(statusLabel('odd')).toBe('odd')
    expect(statusLabel(undefined)).toBe('Unknown')
  })

  test('stats use plus and minus signs, and binary files say so', () => {
    expect(statsText(3, 1)).toBe('+3 −1')
    expect(statsText(0, 0, true)).toBe(BINARY_TEXT)
  })

  test('bad numbers count as zero', () => {
    expect(statsText(-2, NaN)).toBe('+0 −0')
    expect(statsText(2.7, 1)).toBe('+2 −1')
  })
})

describe('fileRow', () => {
  test('shapes a file into text fields', () => {
    expect(fileRow({ path: 'src/a.ts', status: 'modified', added: 3, deleted: 1, binary: false, untracked: false })).toEqual({
      key: 'src/a.ts',
      path: 'src/a.ts',
      statusLabel: 'Modified',
      stats: '+3 −1',
      added: 3,
      deleted: 1,
      binary: false,
      untracked: false,
    })
  })

  test('keeps markup-like path text as plain text', () => {
    const row = fileRow({ path: '<img src=x onerror=alert(1)>.md', status: 'added', added: 1, deleted: 0 })
    expect(row.path).toBe('<img src=x onerror=alert(1)>.md')
    expect(row.key).toBe(row.path)
  })

  test('a missing path becomes an empty string', () => {
    expect(fileRow({}).path).toBe('')
  })
})

describe('syncText', () => {
  test('describes ahead and behind counts', () => {
    expect(syncText(2, 1)).toBe('2 ahead, 1 behind')
    expect(syncText(2, 0)).toBe('2 ahead')
    expect(syncText(0, 4)).toBe('4 behind')
  })

  test('is empty when level', () => {
    expect(syncText(0, 0)).toBe('')
  })
})

describe('buildGitPanelView', () => {
  test('a clean repo shows the clean text and no rows', () => {
    const v = buildGitPanelView(clean)
    expect(v).toMatchObject({
      title: GIT_PANEL_TITLE,
      error: null,
      branchLabel: 'main',
      syncLabel: '',
      summary: '',
      empty: true,
      emptyText: CLEAN_TEXT,
      rows: [],
      commitDraft: '',
      sensitive: [],
    })
  })

  test('a changed repo lists rows and a summary with the totals', () => {
    const v = buildGitPanelView({
      ...clean,
      ahead: 1,
      files: [
        { path: 'a.ts', status: 'modified', added: 3, deleted: 1, binary: false, untracked: false },
        { path: 'b.md', status: 'untracked', added: 0, deleted: 0, binary: false, untracked: true },
      ],
      totals: { files: 2, added: 3, deleted: 1 },
      commitDraft: 'Update 2 files',
    })
    expect(v.empty).toBe(false)
    expect(v.emptyText).toBe('')
    expect(v.summary).toBe('2 files, +3 −1')
    expect(v.syncLabel).toBe('1 ahead')
    expect(v.rows.map((r) => r.path)).toEqual(['a.ts', 'b.md'])
    expect(v.rows[1]).toMatchObject({ statusLabel: 'Untracked', untracked: true })
    expect(v.commitDraft).toBe('Update 2 files')
  })

  test('a single file uses the singular noun', () => {
    const v = buildGitPanelView({
      ...clean,
      files: [{ path: 'a.ts', status: 'modified', added: 1, deleted: 0, binary: false, untracked: false }],
      totals: { files: 1, added: 1, deleted: 0 },
    })
    expect(v.summary).toBe('1 file, +1 −0')
  })

  test('a detached HEAD says so instead of showing null', () => {
    expect(buildGitPanelView({ ...clean, branch: null }).branchLabel).toBe(DETACHED_TEXT)
  })

  test('a failed panel carries the reason as an error and no rows', () => {
    const v = buildGitPanelView({ ok: false, reason: 'status: not a git repository', sensitive: ['.git/config'] })
    expect(v).toMatchObject({
      error: 'status: not a git repository',
      empty: true,
      rows: [],
      commitDraft: '',
      sensitive: ['.git/config'],
    })
  })

  test('a missing or malformed input never throws', () => {
    expect(buildGitPanelView(undefined)).toMatchObject({ error: 'Git status is unavailable', rows: [] })
    expect(buildGitPanelView(null)).toMatchObject({ error: 'Git status is unavailable' })
    expect(buildGitPanelView({ ok: true })).toMatchObject({ empty: true, rows: [], branchLabel: DETACHED_TEXT })
  })

  test('every field is a string, number, boolean or array of those', () => {
    const v = buildGitPanelView({
      ...clean,
      files: [{ path: 'x', status: 'modified', added: 1, deleted: 2, binary: false, untracked: false }],
      sensitive: ['.gitattributes'],
    })
    const scalars = [v.title, v.error, v.branchLabel, v.syncLabel, v.summary, v.emptyText, v.commitDraft]
    for (const s of scalars) expect(typeof s === 'string' || s === null).toBe(true)
    for (const r of v.rows) {
      for (const val of Object.values(r)) expect(['string', 'number', 'boolean']).toContain(typeof val)
    }
    expect(v.sensitive.every((s) => typeof s === 'string')).toBe(true)
  })

  test('does not mutate its input', () => {
    const input = {
      ...clean,
      files: [{ path: 'x', status: 'added', added: 1, deleted: 0, binary: false, untracked: false }],
      totals: { files: 1, added: 1, deleted: 0 },
    }
    const snapshot = JSON.stringify(input)
    buildGitPanelView(input)
    expect(JSON.stringify(input)).toBe(snapshot)
  })
})
