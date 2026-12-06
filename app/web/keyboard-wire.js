// Keyboard wiring for the app shell (backlog 2). Thin DOM glue: shortcuts.js maps a keydown event to an
// action name, and this file runs that action. Element lookups go through the injected document, so
// tests can pass a fake. Text is never written here; focus targets are ids owned by index.html.
import { toggleModeControl } from './mode-control.js'
import { resolve } from './shortcuts.js'

// Panel-focus actions and the element id each one moves focus to.
export const FOCUS_TARGETS = Object.freeze({
  focusTranscript: 'transcript',
  focusComposer: 'composer-text',
  focusSidebar: 'new-task-text',
  focusGitPanel: 'git-panel',
})

const FOCUSABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'])

// Focuses the element with this id. Non-form containers get tabindex -1 so they can take focus.
// Returns true when focus moved.
export function focusById(doc, id) {
  const node = doc?.getElementById?.(id)
  if (!node || typeof node.focus !== 'function') return false
  if (!FOCUSABLE_TAGS.has(node.tagName) && node.getAttribute('tabindex') === null) {
    node.setAttribute('tabindex', '-1')
  }
  node.focus()
  return true
}

// Runs the default behaviour for one action. Returns false for an action with no behaviour here.
function runDefault(action, doc, handlers) {
  if (action === 'send') {
    const composer = doc.getElementById('composer')
    if (!composer || typeof composer.requestSubmit !== 'function') return false
    composer.requestSubmit()
    return true
  }
  if (action === 'cancel') {
    const active = doc.activeElement
    if (!active || typeof active.blur !== 'function') return false
    active.blur()
    return true
  }
  if (action === 'toggleMode') {
    const select = doc.getElementById('mode')
    toggleModeControl(select)
    // Setting .value fires nothing, and the app must hear of it: turning Autopilot on needs a confirmation.
    select?.dispatchEvent?.(new Event('change'))
    return true
  }
  if (FOCUS_TARGETS[action]) return focusById(doc, FOCUS_TARGETS[action])
  return false
}

// Handles one keydown event. Returns the action name when a shortcut ran, otherwise null.
// handlers.<action> overrides the default behaviour for that action when given.
// A handled event gets preventDefault(); composing (IME) and already-handled events are left alone.
export function handleKey(event, doc, handlers = {}) {
  if (!event || event.defaultPrevented || event.isComposing) return null
  const action = resolve(event)
  if (action === null) return null
  const override = handlers[action]
  const ran = typeof override === 'function' ? (override(), true) : runDefault(action, doc, handlers)
  if (!ran) return null
  event.preventDefault?.()
  return action
}

// Listens for keydown on doc. Returns a function that removes the listener.
export function wireKeyboard(doc, handlers = {}) {
  const listener = (event) => {
    handleKey(event, doc, handlers)
  }
  doc.addEventListener('keydown', listener)
  return () => doc.removeEventListener('keydown', listener)
}
