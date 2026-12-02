// Permission mode state for the composer (backlog 2). Pure: no DOM, no storage, no network.
// Only Plan and Ask are offered in the MVP. Autonomous is excluded until ADR-115 is decided.
// Every transition returns a new frozen object; the input state is never mutated.

export const MODES = Object.freeze(['plan', 'ask'])
export const DEFAULT_MODE = 'plan'
export const INVALID_MODE_CODE = 'INVALID_MODE'

export class InvalidModeError extends Error {
  constructor(mode) {
    super(`invalid permission mode: ${String(mode)} (allowed: ${MODES.join(', ')})`)
    this.name = 'InvalidModeError'
    this.code = INVALID_MODE_CODE
    this.mode = mode
  }
}

// True only for a string that is one of MODES. Never throws.
export function isValid(mode) {
  return typeof mode === 'string' && MODES.includes(mode)
}

// Returns the mode when valid; otherwise throws InvalidModeError.
export function assertValid(mode) {
  if (!isValid(mode)) throw new InvalidModeError(mode)
  return mode
}

// Creates a state object. Omitted mode gives DEFAULT_MODE. An invalid mode throws.
export function createModeState(mode = DEFAULT_MODE) {
  return Object.freeze({ mode: assertValid(mode) })
}

// Returns a new state with the given mode. Throws on an invalid mode.
export function set(state, mode) {
  assertValid(state?.mode)
  return createModeState(mode)
}

// Returns a new state with the other mode (Plan <-> Ask).
export function toggle(state) {
  assertValid(state?.mode)
  const i = MODES.indexOf(state.mode)
  return createModeState(MODES[(i + 1) % MODES.length])
}
