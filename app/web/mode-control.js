// DOM glue for the composer's Mode select (#mode). The rules live in mode-state.js; this file only
// reads and writes the select. Values are set through .value and text through textContent only.
import { DEFAULT_MODE, createModeState, isValid, toggle } from './mode-state.js'

// Reads the select's value as a mode state. Anything that is not a valid mode falls back to DEFAULT_MODE.
export function readMode(select) {
  const value = select?.value
  return createModeState(isValid(value) ? value : DEFAULT_MODE)
}

// Writes a mode state into the select. A missing select is ignored.
export function writeMode(select, state) {
  if (!select) return
  select.value = state.mode
}

// Flips the select between Co-pilot and Autopilot. Returns the new state.
export function toggleModeControl(select) {
  const next = toggle(readMode(select))
  writeMode(select, next)
  return next
}

// Re-validates the select whenever it changes and reports the resulting state to onChange.
// Returns the sync function, or null when there is no select to bind.
export function bindModeControl(select, onChange = () => {}) {
  if (!select || typeof select.addEventListener !== 'function') return null
  const sync = () => {
    const state = readMode(select)
    writeMode(select, state)
    onChange(state)
    return state
  }
  select.addEventListener('change', sync)
  return sync
}
