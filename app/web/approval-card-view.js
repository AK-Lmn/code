// Approval card view-model (backlog 8). Pure: no DOM access and no HTML strings. Takes the plain card data
// built by packages/core/src/approval-card.ts and returns text fields only, which the page renders with textContent.
const LINE_KINDS = ['add', 'remove', 'note']
const SIGN = { add: '+', remove: '-', note: '' }

const text = (v) => (v === undefined || v === null ? '' : String(v))

// Diff rows keep the kind, a sign for the page to show, and the line text. Unknown kinds become notes.
export function diffRows(diff) {
  if (!diff || !Array.isArray(diff.lines)) return []
  return diff.lines.map((line) => {
    const kind = LINE_KINDS.includes(line?.kind) ? line.kind : 'note'
    return { kind, sign: SIGN[kind], text: text(line?.text) }
  })
}

export function truncationNote(diff) {
  if (!diff?.truncated) return ''
  const dropped = Number(diff.droppedBytes)
  return `Diff cut: ${Number.isFinite(dropped) ? dropped : 0} bytes not shown`
}

export function approvalCardView(card = {}) {
  const c = card ?? {}
  const tool = text(c.tool) || 'unknown'
  const known = c.known === true
  const rows = c.diff ? diffRows(c.diff) : null
  return {
    title: text(c.title) || `Approve ${tool}?`,
    tool,
    warning: known ? '' : 'Unknown tool: check the arguments carefully before you approve.',
    cls: c.cls ? text(c.cls) : '',
    cwd: c.cwd === undefined || c.cwd === null ? null : text(c.cwd),
    path: c.path === undefined || c.path === null ? null : text(c.path),
    argv: Array.isArray(c.argv) ? c.argv.map(text) : null,
    fields: Array.isArray(c.fields)
      ? c.fields.map((f) => ({ label: text(f?.label), value: text(f?.value) }))
      : [],
    diff: rows === null
      ? null
      : { rows, note: truncationNote(c.diff), empty: rows.length === 0 },
  }
}
