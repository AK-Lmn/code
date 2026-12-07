import { describe, expect, test } from 'bun:test'
import type { ToolCall } from './provider'
import { redact } from './redact'
import {
  ARGV_ITEM_CAP_BYTES,
  DIFF_CAP_BYTES,
  FIELD_CAP_BYTES,
  LCS_CELL_LIMIT,
  buildApprovalCard,
  buildDiff,
  lineOps,
} from './approval-card'

const call = (name: string, args: unknown): ToolCall => ({ id: `c-${name}`, name, args })
const GH = 'ghp_' + 'a'.repeat(30)
// Synthetic truncated PEM fixture (48 bytes, not a real RSA key) for redaction testing (#62).
const PEM = '-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu\n-----END RSA PRIVATE KEY-----'

describe('run_command card', () => {
  test('shows the argv array and the cwd', () => {
    const card = buildApprovalCard(call('run_command', { argv: ['bun', 'test', 'x.test.ts'] }), { cwd: '/proj/app' })
    expect(card.title).toBe('Approve run_command?')
    expect(card.known).toBe(true)
    expect(card.cls).toBe('shell')
    expect(card.argv).toEqual(['bun', 'test', 'x.test.ts'])
    expect(card.cwd).toBe('/proj/app')
    expect(card.diff).toBeNull()
  })

  test('cwd is null when the caller supplies none', () => {
    expect(buildApprovalCard(call('run_command', { argv: ['ls'] })).cwd).toBeNull()
  })

  test('a string argv is shown as one item and a missing argv is empty', () => {
    expect(buildApprovalCard(call('run_command', { argv: 'ls -la' })).argv).toEqual(['ls -la'])
    expect(buildApprovalCard(call('run_command', {})).argv).toEqual([])
  })

  test('non-string argv items are stringified', () => {
    expect(buildApprovalCard(call('run_command', { argv: ['echo', 3, null] })).argv).toEqual(['echo', '3', 'null'])
  })

  test('secret shapes in argv and cwd are redacted', () => {
    const card = buildApprovalCard(call('run_command', { argv: ['git', 'push', `https://x:${GH}@h`] }), {
      cwd: `/root/${GH}`,
    })
    expect(card.argv?.[2]).not.toContain(GH)
    expect(card.argv?.[2]).toContain('[redacted]')
    expect(card.cwd).toBe('/root/[redacted]')
  })

  test('known keys are redacted in argv', () => {
    const card = buildApprovalCard(call('run_command', { argv: ['tool', '--token=SECRET-VALUE-1'] }), {
      cwd: '/SECRET-VALUE-1/dir',
      knownKeys: ['SECRET-VALUE-1'],
    })
    expect(card.argv?.[1]).toBe('--token=[redacted]')
    expect(card.cwd).toBe('/[redacted]/dir')
  })

  test('a long argv item is cut to the item cap', () => {
    const card = buildApprovalCard(call('run_command', { argv: ['x'.repeat(ARGV_ITEM_CAP_BYTES * 2)] }))
    expect(card.argv?.[0]).toContain('[output truncated:')
    expect(card.argv?.[0].length).toBeLessThan(ARGV_ITEM_CAP_BYTES + 100)
  })
})

describe('write_file and edit_file cards', () => {
  test('write_file shows the path and added and removed lines', () => {
    const card = buildApprovalCard(call('write_file', { path: 'src/a.ts', content: 'new' }), {
      before: 'one\ntwo\nthree',
      after: 'one\n2\nthree\nfour',
    })
    expect(card.path).toBe('src/a.ts')
    expect(card.cls).toBe('write')
    expect(card.diff?.lines).toEqual([
      { kind: 'remove', text: 'two' },
      { kind: 'add', text: '2' },
      { kind: 'add', text: 'four' },
    ])
    expect(card.diff?.truncated).toBe(false)
  })

  test('edit_file uses the same diff path', () => {
    const card = buildApprovalCard(call('edit_file', { path: 'r.md', old: 'a', new: 'b' }), {
      before: 'a',
      after: 'b',
    })
    expect(card.tool).toBe('edit_file')
    expect(card.diff?.lines).toEqual([
      { kind: 'remove', text: 'a' },
      { kind: 'add', text: 'b' },
    ])
  })

  test('identical before and after give an empty diff', () => {
    const card = buildApprovalCard(call('write_file', { path: 'a' }), { before: 'same', after: 'same' })
    expect(card.diff).toEqual({ lines: [], truncated: false, droppedBytes: 0 })
  })

  test('no before or after context gives no diff', () => {
    expect(buildApprovalCard(call('write_file', { path: 'a', content: 'x' })).diff).toBeNull()
  })

  test('a one-sided context treats the missing side as empty', () => {
    const card = buildApprovalCard(call('write_file', { path: 'new.txt' }), { after: 'hello' })
    expect(card.diff?.lines).toEqual([{ kind: 'add', text: 'hello' }])
  })

  test('a missing or non-string path is null', () => {
    expect(buildApprovalCard(call('write_file', { path: 5 }), { after: 'x' }).path).toBeNull()
    expect(buildApprovalCard(call('edit_file', {}), { after: 'x' }).path).toBeNull()
  })

  test('a secret in the diff is redacted', () => {
    const card = buildApprovalCard(call('write_file', { path: 'c' }), { before: '', after: `key=${GH}` })
    expect(JSON.stringify(card.diff)).not.toContain(GH)
    expect(card.diff?.lines[0]).toEqual({ kind: 'add', text: 'key=[redacted]' })
  })

  test('a multi-line PEM block leaks no body line', () => {
    const card = buildApprovalCard(call('write_file', { path: 'k.pem' }), { after: PEM })
    const shown = card.diff?.lines.map((l) => l.text).join('\n') ?? ''
    expect(shown).not.toContain('MIIBOgIB')
    expect(shown).not.toContain('END RSA')
    expect(shown).toContain('[redacted]')
  })

  test('a long diff is cut and reports dropped bytes with a note line', () => {
    const after = Array.from({ length: 4000 }, (_, i) => `line number ${i}`).join('\n')
    const card = buildApprovalCard(call('write_file', { path: 'big.txt' }), { before: '', after })
    expect(card.diff?.truncated).toBe(true)
    expect(card.diff?.droppedBytes).toBeGreaterThan(0)
    const last = card.diff?.lines[card.diff.lines.length - 1]
    expect(last?.kind).toBe('note')
    expect(last?.text).toContain('output truncated')
    const kept = card.diff?.lines.filter((l) => l.kind === 'add').map((l) => l.text).join('\n') ?? ''
    expect(new TextEncoder().encode(kept).length).toBeLessThanOrEqual(DIFF_CAP_BYTES)
  })

  test('a cut never splits a multi-byte character', () => {
    const after = 'é'.repeat(DIFF_CAP_BYTES)
    const d = buildDiff('', after)
    expect(d.truncated).toBe(true)
    expect(d.lines.map((l) => l.text).join('')).not.toContain('�')
  })
})

describe('line diff', () => {
  test('finds the changed middle block with an LCS', () => {
    expect(lineOps('a\nb\nc\nd', 'a\nx\nc\ny\nd')).toEqual([
      { op: 'remove', line: 'b' },
      { op: 'add', line: 'x' },
      { op: 'add', line: 'y' },
    ])
  })

  test('empty before and after are handled', () => {
    expect(lineOps('', '')).toEqual([])
    expect(lineOps('', 'a')).toEqual([{ op: 'add', line: 'a' }])
    expect(lineOps('a', '')).toEqual([{ op: 'remove', line: 'a' }])
  })

  test('a large middle block falls back to all removed then all added', () => {
    const side = Math.ceil(Math.sqrt(LCS_CELL_LIMIT)) + 10
    const a = Array.from({ length: side }, (_, i) => `a${i}`).join('\n')
    const b = Array.from({ length: side }, (_, i) => `b${i}`).join('\n')
    const ops = lineOps(a, b)
    expect(ops.length).toBe(side * 2)
    expect(ops.slice(0, side).every((o) => o.op === 'remove')).toBe(true)
    expect(ops.slice(side).every((o) => o.op === 'add')).toBe(true)
  })

  test('a shared prefix and suffix are not reported', () => {
    expect(lineOps('h\nm\nt', 'h\nn\nt')).toEqual([
      { op: 'remove', line: 'm' },
      { op: 'add', line: 'n' },
    ])
  })
})

describe('generic cards', () => {
  test('an unknown tool is marked not known, with no class and generic fields', () => {
    const card = buildApprovalCard(call('delete_everything', { target: 'db', force: true, n: 2 }))
    expect(card.known).toBe(false)
    expect(card.cls).toBeNull()
    expect(card.title).toBe('Approve delete_everything?')
    expect(card.fields.map((f) => [f.label, f.value])).toEqual([
      ['target', 'db'],
      ['force', 'true'],
      ['n', '2'],
    ])
  })

  test('a read-class tool uses generic fields', () => {
    const card = buildApprovalCard(call('read_file', { path: 'README.md' }))
    expect(card.known).toBe(true)
    expect(card.cls).toBe('read')
    expect(card.fields).toEqual([{ label: 'path', value: 'README.md', truncated: false }])
    expect(card.path).toBeNull()
  })

  test('a non-object args value gives no fields', () => {
    expect(buildApprovalCard(call('mystery', 'string-args')).fields).toEqual([])
    expect(buildApprovalCard(call('mystery', null)).fields).toEqual([])
    expect(buildApprovalCard(call('mystery', [1, 2])).fields).toEqual([])
  })

  test('a long generic value is cut to the field cap and flagged', () => {
    const card = buildApprovalCard(call('web_fetch', { url: 'https://e.test/' + 'p'.repeat(FIELD_CAP_BYTES * 2) }))
    expect(card.fields[0].truncated).toBe(true)
    expect(card.fields[0].value).toContain('[output truncated:')
  })

  test('a secret in a generic value and a label is redacted', () => {
    const card = buildApprovalCard(call('web_fetch', { [GH]: `Bearer ${GH}` }))
    expect(JSON.stringify(card)).not.toContain(GH)
    expect(card.fields[0].value).toBe('Bearer [redacted]')
  })

  test('the tool name is redacted and cut', () => {
    const card = buildApprovalCard(call(`weird_${GH}`, {}))
    expect(card.tool).toBe(`weird_${redact(GH)}`)
    expect(card.title).not.toContain(GH)
  })

  test('a custom tool list is honoured', () => {
    const tools = [{ name: 'ping', cls: 'read' as const, description: '', parameters: {} }]
    const card = buildApprovalCard(call('ping', { host: 'h' }), {}, tools)
    expect(card.known).toBe(true)
    expect(card.cls).toBe('read')
    expect(card.fields).toEqual([{ label: 'host', value: 'h', truncated: false }])
  })
})
