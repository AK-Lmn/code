import { describe, expect, test } from 'bun:test'
import type { GitReadResult, ReadCall } from './git'
import {
  buildCommitDraft,
  loadGitPanel,
  parseNumstat,
  parseStatus,
  unquotePath,
  type FileChange,
  type GitRead,
} from './git-panel'

const ok = (stdout: string, sensitive: string[] = []): GitReadResult => ({ ok: true, stdout, sensitive })
const fail = (reason: string, sensitive: string[] = []): GitReadResult => ({ ok: false, reason, sensitive })

// Fake reader keyed by subcommand. Records every call so tests can check the exact argv inputs.
function fakeRead(replies: Partial<Record<string, GitReadResult | (() => never)>>) {
  const calls: ReadCall[] = []
  const read: GitRead = async (call) => {
    calls.push(call)
    const reply = replies[call.sub]
    if (typeof reply === 'function') return reply()
    return reply ?? ok('')
  }
  return { read, calls }
}

const file = (over: Partial<FileChange>): FileChange => ({
  path: 'a.txt',
  status: 'modified',
  added: 0,
  deleted: 0,
  binary: false,
  untracked: false,
  ...over,
})

describe('parseStatus', () => {
  test('reads ahead and behind counts from the branch header', () => {
    const r = parseStatus('## main...origin/main [ahead 2, behind 1]\n M a.txt\n')
    expect(r.ahead).toBe(2)
    expect(r.behind).toBe(1)
    expect(r.entries).toEqual([{ path: 'a.txt', status: 'modified', untracked: false }])
  })

  test('zero counts when the header has no bracket', () => {
    const r = parseStatus('## main...origin/main\n')
    expect(r).toEqual({ ahead: 0, behind: 0, entries: [] })
  })

  test('maps index and worktree codes to status words', () => {
    const text = [
      '## main',
      'M  staged.txt',
      ' M work.txt',
      'A  new.txt',
      ' D gone.txt',
      'D  removed.txt',
      'UU clash.txt',
      'T  link.txt',
    ].join('\n')
    const statuses = parseStatus(text).entries.map((e) => [e.path, e.status])
    expect(statuses).toEqual([
      ['staged.txt', 'modified'],
      ['work.txt', 'modified'],
      ['new.txt', 'added'],
      ['gone.txt', 'deleted'],
      ['removed.txt', 'deleted'],
      ['clash.txt', 'conflicted'],
      ['link.txt', 'type changed'],
    ])
  })

  test('marks untracked files and skips ignored ones', () => {
    const r = parseStatus('## main\n?? notes.md\n!! build/\n')
    expect(r.entries).toEqual([{ path: 'notes.md', status: 'untracked', untracked: true }])
  })

  test('takes the new path of a rename', () => {
    const r = parseStatus('## main\nR  old name.txt -> new name.txt\n')
    expect(r.entries).toEqual([{ path: 'new name.txt', status: 'renamed', untracked: false }])
  })

  test('unknown codes are kept, not dropped', () => {
    const r = parseStatus('## main\nX  odd.txt\n')
    expect(r.entries).toEqual([{ path: 'odd.txt', status: 'unknown', untracked: false }])
  })

  test('an empty status has no entries', () => {
    expect(parseStatus('## main\n')).toEqual({ ahead: 0, behind: 0, entries: [] })
    expect(parseStatus('')).toEqual({ ahead: 0, behind: 0, entries: [] })
  })
})

describe('parseNumstat', () => {
  test('reads added and deleted counts per path', () => {
    const m = parseNumstat('3\t1\tsrc/a.ts\n10\t0\tb.md\n')
    expect(m.get('src/a.ts')).toEqual({ added: 3, deleted: 1, binary: false })
    expect(m.get('b.md')).toEqual({ added: 10, deleted: 0, binary: false })
  })

  test('binary files show dashes and count as zero with a flag', () => {
    const m = parseNumstat('-\t-\timage.png\n')
    expect(m.get('image.png')).toEqual({ added: 0, deleted: 0, binary: true })
  })

  test('keeps tabs in a path and ignores malformed lines', () => {
    const m = parseNumstat('1\t2\tweird\tname\nnot a row\n\n')
    expect(m.get('weird\tname')).toEqual({ added: 1, deleted: 2, binary: false })
    expect(m.size).toBe(1)
  })
})

describe('unquotePath', () => {
  test('leaves plain paths alone', () => {
    expect(unquotePath('src/a b.ts')).toBe('src/a b.ts')
  })

  test('decodes C escapes', () => {
    expect(unquotePath('"a\\tb\\"c\\\\d"')).toBe('a\tb"c\\d')
  })

  test('decodes octal escapes as UTF-8 bytes', () => {
    // "é" is 0xC3 0xA9 in UTF-8, written as octal escapes by git.
    expect(unquotePath('"caf\\303\\251.txt"')).toBe('café.txt')
  })

  test('a lone quote is not treated as quoted', () => {
    expect(unquotePath('"')).toBe('"')
  })
})

describe('buildCommitDraft', () => {
  test('is empty when nothing changed', () => {
    expect(buildCommitDraft([])).toBe('')
  })

  test('names a single file in the subject', () => {
    const draft = buildCommitDraft([file({ path: 'src/a.ts', added: 2, deleted: 1 })])
    expect(draft).toBe('Update src/a.ts\n\n- modified src/a.ts (+2 -1)')
  })

  test('counts several files in the subject and lists each one', () => {
    const draft = buildCommitDraft([file({ path: 'a' }), file({ path: 'b', added: 4 })])
    expect(draft.split('\n')[0]).toBe('Update 2 files')
    expect(draft).toContain('- modified b (+4 -0)')
  })

  test('uses Remove when every file is deleted', () => {
    const draft = buildCommitDraft([file({ path: 'x', status: 'deleted', deleted: 9 })])
    expect(draft.split('\n')[0]).toBe('Remove x')
  })

  test('uses Add when every file is new or untracked', () => {
    const draft = buildCommitDraft([file({ path: 'x', status: 'added' }), file({ path: 'y', status: 'untracked', untracked: true })])
    expect(draft.split('\n')[0]).toBe('Add 2 files')
  })

  test('a mixed change set says Update', () => {
    const draft = buildCommitDraft([file({ path: 'x', status: 'added' }), file({ path: 'y', status: 'deleted' })])
    expect(draft.split('\n')[0]).toBe('Update 2 files')
  })
})

describe('loadGitPanel', () => {
  test('combines status, branch and numstat into one panel', async () => {
    const { read, calls } = fakeRead({
      status: ok('## main...origin/main [ahead 1]\n M src/a.ts\n?? notes.md\n'),
      branch: ok('main\n'),
      diff: ok('3\t1\tsrc/a.ts\n'),
    })
    const panel = await loadGitPanel(read)
    expect(panel).toEqual({
      ok: true,
      branch: 'main',
      ahead: 1,
      behind: 0,
      files: [
        { path: 'src/a.ts', status: 'modified', added: 3, deleted: 1, binary: false, untracked: false },
        { path: 'notes.md', status: 'untracked', added: 0, deleted: 0, binary: false, untracked: true },
      ],
      totals: { files: 2, added: 3, deleted: 1 },
      commitDraft: 'Update 2 files\n\n- modified src/a.ts (+3 -1)\n- untracked notes.md (+0 -0)',
      sensitive: [],
    })
    expect(calls).toEqual([
      { sub: 'status', flags: ['-s', '-b'] },
      { sub: 'branch', flags: ['--show-current'] },
      { sub: 'diff', flags: ['--numstat', '--no-renames'] },
    ])
  })

  test('issues only read-only subcommands with no revisions or paths', async () => {
    const { read, calls } = fakeRead({})
    await loadGitPanel(read)
    for (const c of calls) {
      expect(c.revs).toBeUndefined()
      expect(c.paths).toBeUndefined()
    }
  })

  test('a clean repo gives an empty file list and an empty draft', async () => {
    const { read } = fakeRead({ status: ok('## main\n'), branch: ok('main\n'), diff: ok('') })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: true, files: [], totals: { files: 0, added: 0, deleted: 0 }, commitDraft: '' })
  })

  test('a detached HEAD gives a null branch', async () => {
    const { read } = fakeRead({ status: ok('## HEAD (no branch)\n'), branch: ok('\n'), diff: ok('') })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: true, branch: null })
  })

  test('a diff failure on a repo with no commits is reported, not swallowed', async () => {
    const { read } = fakeRead({ status: ok('## No commits yet on main\n?? a.txt\n'), branch: ok('main\n'), diff: fail('bad revision') })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: false, reason: 'diff: bad revision' })
  })

  test('a failed status stops the load and names the call', async () => {
    const { read, calls } = fakeRead({ status: fail('not a git repository') })
    const panel = await loadGitPanel(read)
    expect(panel).toEqual({ ok: false, reason: 'status: not a git repository', sensitive: [] })
    // The three reads start together; the status failure still decides the reason.
    expect(calls.map((c) => c.sub)).toEqual(['status', 'branch', 'diff'])
  })

  test('a failed branch call is reported, and the diff read runs alongside it', async () => {
    const { read, calls } = fakeRead({ status: ok('## main\n'), branch: fail('refused: repo config') })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: false, reason: 'branch: refused: repo config' })
    expect(calls.map((c) => c.sub)).toEqual(['status', 'branch', 'diff'])
  })

  test('a failed diff call returns the failure', async () => {
    const { read } = fakeRead({ status: ok('## main\n'), branch: ok('main\n'), diff: fail('output too large') })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: false, reason: 'diff: output too large' })
  })

  test('a thrown read becomes a failure rather than a rejection', async () => {
    const { read } = fakeRead({ status: () => { throw new Error('spawn failed') } })
    const panel = await loadGitPanel(read)
    expect(panel).toEqual({ ok: false, reason: 'status: spawn failed', sensitive: [] })
  })

  test('sensitive paths from every call are collected once', async () => {
    const { read } = fakeRead({
      status: ok('## main\n', ['.git/config']),
      branch: ok('main\n', ['.git/config', '.gitattributes']),
      diff: ok('', ['.git/config']),
    })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: true, sensitive: ['.git/config', '.gitattributes'] })
  })

  test('sensitive paths are kept on failure too', async () => {
    const { read } = fakeRead({ status: fail('refused', ['.git/hooks/pre-commit']) })
    const panel = await loadGitPanel(read)
    expect(panel).toEqual({ ok: false, reason: 'status: refused', sensitive: ['.git/hooks/pre-commit'] })
  })

  test('binary files report binary with zero counts', async () => {
    const { read } = fakeRead({
      status: ok('## main\n M logo.png\n'),
      branch: ok('main\n'),
      diff: ok('-\t-\tlogo.png\n'),
    })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: true, files: [{ path: 'logo.png', binary: true, added: 0, deleted: 0 }] })
  })

  test('an untracked file in status is not dropped when numstat omits it', async () => {
    const { read } = fakeRead({ status: ok('## main\n?? new.txt\n'), branch: ok('main\n'), diff: ok('') })
    const panel = await loadGitPanel(read)
    expect(panel).toMatchObject({ ok: true, files: [{ path: 'new.txt', untracked: true }] })
  })
})
