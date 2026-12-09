// Keyboard shortcut map for the app (backlog 2). Pure: no DOM, no listeners.
// A combo string is modifiers plus one key, joined by '+': 'mod+enter', 'mod+shift+t', 'escape'.
// 'mod' matches Ctrl or Cmd. 'shift' must match exactly; any other modifier is not part of the grammar.
// Wiring into app.js happens in a later step.

export const ACTIONS = Object.freeze([
  'send',
  'cancel',
  'toggleMode',
  'focusTranscript',
  'focusComposer',
  'focusSidebar',
  'focusGitPanel',
  'zoomIn',
  'zoomOut',
  'zoomReset',
])

// The MVP keymap (plan section 3 and 14: send, cancel, mode toggle, panel focus).
export const DEFAULT_BINDINGS = Object.freeze([
  { combo: 'mod+enter', action: 'send' },
  { combo: 'escape', action: 'cancel' },
  { combo: 'mod+shift+m', action: 'toggleMode' },
  { combo: 'mod+shift+t', action: 'focusTranscript' },
  { combo: 'mod+shift+i', action: 'focusComposer' },
  { combo: 'mod+shift+s', action: 'focusSidebar' },
  { combo: 'mod+shift+g', action: 'focusGitPanel' },
  // Zoom: Cmd+= and Cmd++ (which is Shift+=) zoom in, Cmd+- zooms out, Cmd+0 resets.
  { combo: 'mod+=', action: 'zoomIn' },
  { combo: 'mod+shift++', action: 'zoomIn' },
  { combo: 'mod++', action: 'zoomIn' },
  { combo: 'mod+-', action: 'zoomOut' },
  { combo: 'mod+0', action: 'zoomReset' },
])

export class ShortcutError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'ShortcutError'
    this.code = code
  }
}

// Parses 'mod+shift+t' into { mod, shift, key }. Throws ShortcutError on a bad combo.
export function parseCombo(combo) {
  if (typeof combo !== 'string' || combo.trim() === '') {
    throw new ShortcutError(`empty combo: ${String(combo)}`, 'BAD_COMBO')
  }
  let text = combo.trim().toLowerCase()
  // A trailing '+' is the plus key itself ('mod++'), not a separator.
  const plus = text === '+' || text.endsWith('++')
  if (plus) text = text.slice(0, -1)
  const parts = text.split('+')
  const key = plus ? '+' : parts.pop()
  if (plus && parts[parts.length - 1] === '') parts.pop()
  if (!key) throw new ShortcutError(`combo has no key: ${combo}`, 'BAD_COMBO')
  const seen = new Set()
  let mod = false
  let shift = false
  for (const p of parts) {
    if (p !== 'mod' && p !== 'shift') throw new ShortcutError(`unknown modifier "${p}" in ${combo}`, 'BAD_COMBO')
    if (seen.has(p)) throw new ShortcutError(`repeated modifier "${p}" in ${combo}`, 'BAD_COMBO')
    seen.add(p)
    if (p === 'mod') mod = true
    else shift = true
  }
  return { mod, shift, key }
}

// Canonical form of a combo, so 'Shift+Mod+T' and 'mod+shift+t' compare equal.
export function canonicalCombo(combo) {
  const { mod, shift, key } = parseCombo(combo)
  return [mod ? 'mod' : null, shift ? 'shift' : null, key].filter(Boolean).join('+')
}

// Lists every binding whose canonical combo is shared with another binding.
// Returns [{ combo, actions }]. An empty array means no conflicts.
export function findConflicts(bindings = DEFAULT_BINDINGS) {
  const byCombo = new Map()
  for (const b of bindings) {
    const c = canonicalCombo(b.combo)
    if (!byCombo.has(c)) byCombo.set(c, [])
    byCombo.get(c).push(b.action)
  }
  return [...byCombo.entries()]
    .filter(([, actions]) => actions.length > 1)
    .map(([combo, actions]) => ({ combo, actions }))
}

// Builds a validated keymap: throws ShortcutError on an unknown action, a bad combo, or any conflict.
export function buildKeymap(bindings = DEFAULT_BINDINGS) {
  for (const b of bindings) {
    if (!ACTIONS.includes(b.action)) throw new ShortcutError(`unknown action: ${String(b.action)}`, 'BAD_ACTION')
    parseCombo(b.combo)
  }
  const conflicts = findConflicts(bindings)
  if (conflicts.length > 0) {
    const first = conflicts[0]
    throw new ShortcutError(`combo ${first.combo} is bound to ${first.actions.join(', ')}`, 'CONFLICT')
  }
  return Object.freeze(bindings.map((b) => Object.freeze({ combo: canonicalCombo(b.combo), action: b.action })))
}

// Keymap used by the app. Built once; a conflict in DEFAULT_BINDINGS fails at import time.
export const KEYMAP = buildKeymap(DEFAULT_BINDINGS)

// Reads an event-like object { key, ctrlKey, metaKey, shiftKey }. Missing fields count as false.
// Returns { mod, shift, key } with the key lowercased, or null when there is no key.
export function eventCombo(event) {
  if (!event || typeof event.key !== 'string' || event.key === '') return null
  return {
    mod: Boolean(event.ctrlKey || event.metaKey),
    shift: Boolean(event.shiftKey),
    key: event.key.toLowerCase(),
  }
}

// Maps a keyboard event to an action name, or null when no binding matches.
export function resolve(event, keymap = KEYMAP) {
  const ev = eventCombo(event)
  if (ev === null) return null
  for (const b of keymap) {
    const c = parseCombo(b.combo)
    if (c.key === ev.key && c.mod === ev.mod && c.shift === ev.shift) return b.action
  }
  return null
}

// Combos bound to an action, in keymap order. Useful for help text.
export function combosFor(action, keymap = KEYMAP) {
  return keymap.filter((b) => b.action === action).map((b) => b.combo)
}
