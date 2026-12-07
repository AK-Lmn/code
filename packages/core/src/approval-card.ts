// Approval card model (backlog 8). Pure: no IO. Builds the data an approval card shows from a ToolCall
// plus caller-supplied context (cwd, before and after text). Every displayed string passes through redact()
// and long text is cut with truncateOutput(). The loopback approval server (app/server/approval.ts) is not touched.
import { TOOLS, type ToolDef } from './modes'
import type { ToolCall } from './provider'
import { redact } from './redact'
import { truncateOutput } from './tools/truncate'

export const FIELD_CAP_BYTES = 1024
export const ARGV_ITEM_CAP_BYTES = 512
export const DIFF_CAP_BYTES = 16 * 1024
// Upper bound on LCS table cells. Above it the middle block is shown as all removed, then all added.
export const LCS_CELL_LIMIT = 250_000

export type DiffKind = 'add' | 'remove' | 'note'
export interface DiffLine { readonly kind: DiffKind; readonly text: string }
export interface CardDiff { readonly lines: readonly DiffLine[]; readonly truncated: boolean; readonly droppedBytes: number }
export interface CardField { readonly label: string; readonly value: string; readonly truncated: boolean }
export interface CardContext {
  readonly cwd?: string
  readonly before?: string
  readonly after?: string
  readonly knownKeys?: readonly string[]
}

export interface ApprovalCard {
  readonly tool: string
  readonly known: boolean
  readonly cls: ToolDef['cls'] | null
  readonly title: string
  readonly argv: readonly string[] | null
  readonly cwd: string | null
  readonly path: string | null
  readonly fields: readonly CardField[]
  readonly diff: CardDiff | null
}

export interface DiffOp { readonly op: 'add' | 'remove' | 'same'; readonly line: string }

const asArgs = (args: unknown): Record<string, unknown> =>
  typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {}

const asText = (v: unknown): string => {
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v) ?? String(v)
  } catch {
    return String(v)
  }
}

// Redacts first, then cuts. Redacting first means a cut can never leave a partial secret visible.
function show(raw: string, keys: readonly string[], cap = FIELD_CAP_BYTES): string {
  return truncateOutput(redact(raw, keys), cap).text
}

function field(label: string, raw: string, keys: readonly string[]): CardField {
  const t = truncateOutput(redact(raw, keys), FIELD_CAP_BYTES)
  return { label: show(label, keys, 128), value: t.text, truncated: t.truncated }
}

// Line diff between two texts. Common prefix and suffix are stripped first, then an LCS runs on the middle.
export function lineOps(before: string, after: string): DiffOp[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  let lo = 0
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++
  let hiA = a.length
  let hiB = b.length
  while (hiA > lo && hiB > lo && a[hiA - 1] === b[hiB - 1]) {
    hiA--
    hiB--
  }
  return middleOps(a.slice(lo, hiA), b.slice(lo, hiB))
}

// With keepSame the unchanged lines are listed too, for a diff that shows context.
export function middleOps(a: string[], b: string[], keepSame = false): DiffOp[] {
  const m = a.length
  const n = b.length
  const allChanged = (): DiffOp[] => [
    ...a.map((line): DiffOp => ({ op: 'remove', line })),
    ...b.map((line): DiffOp => ({ op: 'add', line })),
  ]
  if (m === 0 || n === 0 || (m + 1) * (n + 1) > LCS_CELL_LIMIT) return allChanged()

  const w = n + 1
  const dp = new Uint32Array((m + 1) * w)
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * w + j] =
        a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
    }
  }
  const ops: DiffOp[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      if (keepSame) ops.push({ op: 'same', line: a[i] })
      i++
      j++
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      ops.push({ op: 'remove', line: a[i++] })
    } else {
      ops.push({ op: 'add', line: b[j++] })
    }
  }
  while (i < m) ops.push({ op: 'remove', line: a[i++] })
  while (j < n) ops.push({ op: 'add', line: b[j++] })
  return ops
}

// Lines start with '+' or '-'. Anything else is the truncation marker, which is shown as a note.
function toLine(s: string): DiffLine {
  if (s.startsWith('+')) return { kind: 'add', text: s.slice(1) }
  if (s.startsWith('-')) return { kind: 'remove', text: s.slice(1) }
  return { kind: 'note', text: s }
}

export function buildDiff(before: string, after: string, keys: readonly string[] = []): CardDiff {
  const ops = lineOps(before, after)
  if (ops.length === 0) return { lines: [], truncated: false, droppedBytes: 0 }
  // Whole text is redacted before the cut, so multi-line secrets (PEM blocks) are masked as one block.
  const raw = ops.map((o) => (o.op === 'add' ? '+' : '-') + o.line).join('\n')
  const t = truncateOutput(redact(raw, keys), DIFF_CAP_BYTES)
  return { lines: t.text.split('\n').map(toLine), truncated: t.truncated, droppedBytes: t.droppedBytes }
}

function genericFields(args: Record<string, unknown>, keys: readonly string[]): CardField[] {
  return Object.entries(args).map(([k, v]) => field(k, asText(v), keys))
}

export function buildApprovalCard(call: ToolCall, ctx: CardContext = {}, tools: readonly ToolDef[] = TOOLS): ApprovalCard {
  const keys = ctx.knownKeys ?? []
  const args = asArgs(call.args)
  const def = tools.find((t) => t.name === call.name)
  const tool = show(asText(call.name), keys, 128)
  const base: ApprovalCard = {
    tool,
    known: def !== undefined,
    cls: def?.cls ?? null,
    title: `Approve ${tool}?`,
    argv: null,
    cwd: null,
    path: null,
    fields: [],
    diff: null,
  }
  if (def === undefined) return { ...base, fields: genericFields(args, keys) }

  switch (def.name) {
    case 'run_command': {
      const raw = args.argv
      const argv = Array.isArray(raw)
        ? raw.map((x) => show(asText(x), keys, ARGV_ITEM_CAP_BYTES))
        : typeof raw === 'string'
          ? [show(raw, keys, ARGV_ITEM_CAP_BYTES)]
          : []
      return { ...base, argv, cwd: ctx.cwd === undefined ? null : show(ctx.cwd, keys) }
    }
    case 'write_file':
    case 'edit_file': {
      const path = typeof args.path === 'string' ? show(args.path, keys) : null
      const hasContext = ctx.before !== undefined || ctx.after !== undefined
      const diff = hasContext ? buildDiff(ctx.before ?? '', ctx.after ?? '', keys) : null
      return { ...base, path, diff }
    }
    default:
      return { ...base, fields: genericFields(args, keys) }
  }
}
