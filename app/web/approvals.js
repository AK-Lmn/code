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

// Characters that draw nothing or reorder what is drawn (controls, bidi, zero width). Newline and tab are fine.
const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu
const BLANK = /^[\s\p{Cc}\p{Default_Ignorable_Code_Point}]*$/u
const BLANK_RUN = 4

// The text as it will be drawn: hidden characters spelled out, and a long run of blank lines folded into one line
// that says so, so that nothing can be pushed far below what the person reads.
function visible(raw) {
  const out = []
  let blank = []
  let folded = false
  let hidden = 0
  const spell = (line) => line.replace(HIDDEN, (c) => `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`)
  const flush = () => {
    if (blank.length >= BLANK_RUN) {
      folded = true
      out.push(`[${blank.length} blank lines]`)
    } else out.push(...blank.map(spell))
    blank = []
  }
  for (const line of raw.split('\n')) {
    hidden += line.match(HIDDEN)?.length ?? 0
    if (BLANK.test(line)) blank.push(line)
    else {
      flush()
      out.push(spell(line))
    }
  }
  flush()
  const lines = raw.replace(/\n$/, '').split('\n').length
  const notes = []
  if (hidden > 0) notes.push(`${hidden} invisible or control characters, shown as [U+....]`)
  if (folded) notes.push('long runs of blank lines are folded: read to the end')
  return { text: out.join('\n'), lines, notes }
}

// The one card that covers future calls (ADR-126), so it looks and reads unlike the card for a single action.
function describeAutopilot(c) {
  c.className = 'card autopilot'
  c.append(el('strong', '', 'Turn on Autopilot?'))
  c.append(el('p', '', 'Tasks you switch to Autopilot change files and run commands without asking you. Commands are not sandboxed: they can read and send anything your account can. This lasts until Flisk Code is restarted.'))
}

// Claude (this computer) is turned on for good, not for one action (ADR-125).
function describeAiLogin(c) {
  c.className = 'card autopilot'
  c.append(el('strong', '', 'Turn on Claude (this computer)?'))
  c.append(el('p', '', 'Your own Claude Code, with its own sign-in, works in this project. What it reads goes to Anthropic under your account. It asks before changes and commands, except in Autopilot. Commands are not sandboxed. For the owner of this computer only. It stays on after restarts until you turn it off in Settings.'))
}

// Also covers future calls: reading in another folder (ADR-135).
function describeFolder(c) {
  c.className = 'card autopilot'
  c.append(el('strong', '', 'Let this task work in another folder?'))
  c.append(el('p', '', 'It reads files there without asking (secret files stay refused) and changes them like project files: with a card in Co-pilot, without asking in Autopilot. What it reads goes to the model. This lasts until Flisk Code is restarted.'))
}

function card(a) {
  const { tool, args, autopilot, aiLogin } = a.payload ?? {}
  const c = el('div', 'card')
  if (autopilot === true) describeAutopilot(c)
  else if (aiLogin) describeAiLogin(c)
  else if (tool === 'add_folder') describeFolder(c)
  else c.append(el('strong', '', visible(String(tool ?? 'unknown')).text))
  const a2 = args && typeof args === 'object' ? args : {}
  const host = { maps: 'maps.flisk.si', weather: 'open-meteo.com' }[/^(maps|weather)_/.exec(tool)?.[1]]
  if (host) c.append(el('div', 'warn', `Sends the values below over the internet to ${host}.`))
  if (typeof a2.path === 'string') c.append(el('div', 'muted', `path: ${visible(a2.path).text}`))
  // Every other argument is shown in full, so nothing the person approves is hidden (a flag, a timeout, a second text).
  for (const [key, value] of Object.entries(a2)) {
    const shownAsPath = key === 'path' && typeof value === 'string'
    const v = visible(typeof value === 'string' ? value : JSON.stringify(value, null, 2))
    // The path has its own line above; it still gets the warning when it carries a hidden character.
    if (!shownAsPath) c.append(el('div', 'muted', v.lines > 1 ? `${visible(key).text} (${v.lines} lines)` : visible(key).text))
    if (v.notes.length > 0) c.append(el('div', 'warn', `${visible(key).text}: ${v.notes.join('; ')}`))
    if (!shownAsPath) c.append(el('pre', '', v.text))
  }
  const row = el('div', 'row')
  const button = (into, cls, label, path, extra) => {
    const b = el('button', cls, label)
    b.type = 'button'
    b.addEventListener('click', async () => {
      b.disabled = true
      const err = await post(path, { approvalId: a.approvalId, payloadSha256: a.payloadSha256, ...extra?.() }).catch(() => `${path} failed`)
      await refresh()
      // The card stays on screen across refreshes, so a failed decision must leave it usable.
      if (err) {
        b.disabled = false
        statusEl.textContent = err
      }
    })
    into.append(b)
  }
  const labels = autopilot === true ? ['Turn on Autopilot', 'Keep Co-pilot'] : aiLogin ? ['Turn on Claude', 'Keep it off'] : tool === 'add_folder' ? ['Allow this folder', 'Do not allow'] : ['Approve', 'Deny']
  button(row, 'approve', labels[0], '/approve')
  if (a.exact) button(row, '', 'Allow this exact command for this task', '/approve', () => ({ always: true }))
  button(row, 'deny', labels[1], '/deny')
  c.append(row)
  if (autopilot !== true && !aiLogin) {
    const instead = el('div', 'row')
    const note = el('textarea', 'note')
    note.rows = 2
    note.maxLength = 2000
    note.placeholder = 'What should it do instead?'
    note.ariaLabel = note.placeholder
    instead.append(note)
    button(instead, 'deny', 'Deny and say what to do instead', '/deny', () => ({ note: note.value }))
    c.append(instead)
  }
  return c
}

// Cards already on screen are left alone: rebuilding one would throw away the person's place in it.
const onScreen = new Map()

async function refresh() {
  const r = await fetch('/pending', { headers: { 'x-approval-nonce': secret } }).catch(() => null)
  if (!r || !r.ok) { statusEl.textContent = 'Cannot load approvals. Open the link from the launcher or the app again.'; return }
  const { approvals } = await r.json()
  statusEl.textContent = approvals.length === 0 ? 'Nothing waiting for approval.' : `${approvals.length} waiting`
  const waiting = new Set(approvals.map((a) => a.approvalId))
  for (const [id, node] of onScreen) {
    if (waiting.has(id)) continue
    node.remove()
    onScreen.delete(id)
  }
  for (const a of approvals) {
    if (onScreen.has(a.approvalId)) continue
    const node = card(a)
    onScreen.set(a.approvalId, node)
    listEl.append(node)
  }
}

refresh()
setInterval(refresh, 2000)
