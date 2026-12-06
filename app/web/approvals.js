// Approval page, served by the approval origin (ADR-105). The secret arrives only in the URL fragment, is moved
// into memory and removed from the address bar. All text is rendered with textContent, never as HTML.
const secret = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
const statusEl = document.getElementById('status')
const listEl = document.getElementById('list')

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

async function post(path, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-approval-nonce': secret },
    body: JSON.stringify({ ...body, nonce: secret }),
  })
  return r.ok ? null : `${path} failed: HTTP ${r.status}`
}

function card(a) {
  const { tool, args } = a.payload ?? {}
  const c = el('div', 'card')
  c.append(el('strong', '', String(tool ?? 'unknown')))
  const a2 = args && typeof args === 'object' ? args : {}
  if (typeof a2.path === 'string') c.append(el('div', 'muted', `path: ${a2.path}`))
  // Every other argument is shown, so nothing the person approves is hidden (a flag, a timeout, a second text).
  for (const [key, value] of Object.entries(a2)) {
    if (key === 'path' && typeof value === 'string') continue
    c.append(el('div', 'muted', key), el('pre', '', typeof value === 'string' ? value : JSON.stringify(value, null, 2)))
  }
  const row = el('div', 'row')
  for (const [label, path] of [['Approve', '/approve'], ['Deny', '/deny']]) {
    const b = el('button', label.toLowerCase(), label)
    b.type = 'button'
    b.addEventListener('click', async () => {
      b.disabled = true
      const err = await post(path, { approvalId: a.approvalId, payloadSha256: a.payloadSha256 })
      await refresh()
      if (err) statusEl.textContent = err
    })
    row.append(b)
  }
  c.append(row)
  return c
}

async function refresh() {
  const r = await fetch('/pending', { headers: { 'x-approval-nonce': secret } }).catch(() => null)
  if (!r || !r.ok) { statusEl.textContent = 'Cannot load approvals. Open the link from the launcher or the app again.'; return }
  const { approvals } = await r.json()
  statusEl.textContent = approvals.length === 0 ? 'Nothing waiting for approval.' : `${approvals.length} waiting`
  listEl.replaceChildren(...approvals.map(card))
}

refresh()
setInterval(refresh, 2000)
