import { describe, expect, test } from 'bun:test'
import { assertValid, createModeState, DEFAULT_MODE, INVALID_MODE_CODE, InvalidModeError, isValid, MODES, set, toggle } from './mode-state.js'
import { bindModeControl, readMode, toggleModeControl, writeMode } from './mode-control.js'

describe('modes', () => {
  test('offers ask and autopilot only, with ask as the default', () => {
    expect(MODES).toEqual(['ask', 'autopilot'])
    expect(DEFAULT_MODE).toBe('ask')
    expect(Object.isFrozen(MODES)).toBe(true)
  })

  test('the removed plan mode is not valid', () => {
    expect(isValid('plan')).toBe(false)
    expect(() => createModeState('plan')).toThrow(InvalidModeError)
  })

  test('isValid accepts only the exact strings', () => {
    expect(isValid('ask')).toBe(true)
    expect(isValid('autopilot')).toBe(true)
    expect(isValid('Ask')).toBe(false)
    expect(isValid(' ask')).toBe(false)
    expect(isValid(undefined)).toBe(false)
    expect(isValid(null)).toBe(false)
    expect(isValid(1)).toBe(false)
  })

  test('assertValid returns the mode or throws', () => {
    expect(assertValid('autopilot')).toBe('autopilot')
    expect(() => assertValid('run')).toThrow(InvalidModeError)
  })
})

describe('createModeState', () => {
  test('defaults to ask and is frozen', () => {
    const s = createModeState()
    expect(s).toEqual({ mode: 'ask' })
    expect(Object.isFrozen(s)).toBe(true)
  })

  test('invalid mode throws a stable error code', () => {
    try {
      createModeState('bogus')
      throw new Error('expected a throw')
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidModeError)
      expect((e as InvalidModeError).code).toBe(INVALID_MODE_CODE)
      expect(INVALID_MODE_CODE).toBe('INVALID_MODE')
      expect((e as InvalidModeError).mode).toBe('bogus')
      expect((e as Error).message).toContain('bogus')
    }
  })
})

describe('toggle', () => {
  test('flips ask to autopilot and back', () => {
    const a = createModeState('ask')
    const b = toggle(a)
    expect(b.mode).toBe('autopilot')
    expect(toggle(b).mode).toBe('ask')
  })

  test('does not mutate the input and returns a new frozen object', () => {
    const a = createModeState('ask')
    const b = toggle(a)
    expect(a.mode).toBe('ask')
    expect(b).not.toBe(a)
    expect(Object.isFrozen(b)).toBe(true)
  })

  test('throws on a corrupt input state', () => {
    expect(() => toggle({ mode: 'plan' })).toThrow(InvalidModeError)
    expect(() => toggle(undefined)).toThrow(InvalidModeError)
  })
})

describe('set', () => {
  test('returns a new state with the given mode', () => {
    const a = createModeState('ask')
    const b = set(a, 'autopilot')
    expect(b.mode).toBe('autopilot')
    expect(a.mode).toBe('ask')
    expect(set(b, 'autopilot')).toEqual({ mode: 'autopilot' })
  })

  test('rejects an invalid target mode and leaves state unchanged', () => {
    const a = createModeState('autopilot')
    expect(() => set(a, 'plan')).toThrow(InvalidModeError)
    expect(a.mode).toBe('autopilot')
  })
})

describe('mode control', () => {
type Listener = () => void

// Minimal select stand-in: a value and a change listener list. No DOM.
function fakeSelect(value: string) {
  const listeners: Listener[] = []
  return {
    value,
    addEventListener(type: string, fn: Listener) {
      if (type === 'change') listeners.push(fn)
    },
    fire() {
      for (const fn of listeners) fn()
    },
    listenerCount: () => listeners.length,
  }
}

describe('readMode', () => {
  test('returns the select value as a frozen mode state', () => {
    const s = readMode(fakeSelect('autopilot'))
    expect(s).toEqual({ mode: 'autopilot' })
    expect(Object.isFrozen(s)).toBe(true)
  })

  test('falls back to ask for an invalid value', () => {
    expect(readMode(fakeSelect('plan')).mode).toBe('ask')
    expect(readMode(fakeSelect('')).mode).toBe('ask')
  })

  test('falls back to ask when there is no select', () => {
    expect(readMode(null).mode).toBe('ask')
    expect(readMode(undefined).mode).toBe('ask')
  })
})

describe('writeMode', () => {
  test('sets the select value to the state mode', () => {
    const sel = fakeSelect('ask')
    writeMode(sel, { mode: 'autopilot' })
    expect(sel.value).toBe('autopilot')
  })

  test('ignores a missing select', () => {
    expect(() => writeMode(null, { mode: 'autopilot' })).not.toThrow()
  })
})

describe('toggleModeControl', () => {
  test('flips the select from ask to autopilot and back, and returns the new state', () => {
    const sel = fakeSelect('ask')
    expect(toggleModeControl(sel)).toEqual({ mode: 'autopilot' })
    expect(sel.value).toBe('autopilot')
    expect(toggleModeControl(sel)).toEqual({ mode: 'ask' })
    expect(sel.value).toBe('ask')
  })

  test('an invalid select value becomes ask first, then toggles to autopilot', () => {
    const sel = fakeSelect('bogus')
    expect(toggleModeControl(sel).mode).toBe('autopilot')
    expect(sel.value).toBe('autopilot')
  })
})

describe('bindModeControl', () => {
  test('returns null and does nothing without a select', () => {
    expect(bindModeControl(null)).toBeNull()
    expect(bindModeControl(undefined)).toBeNull()
  })

  test('on change, normalizes an invalid value to ask and reports the state', () => {
    const sel = fakeSelect('nope')
    const seen: string[] = []
    bindModeControl(sel, (s: { mode: string }) => seen.push(s.mode))
    sel.fire()
    expect(sel.value).toBe('ask')
    expect(seen).toEqual(['ask'])
  })

  test('on change, reports a valid value unchanged', () => {
    const sel = fakeSelect('autopilot')
    const seen: string[] = []
    bindModeControl(sel, (s: { mode: string }) => seen.push(s.mode))
    sel.fire()
    expect(sel.value).toBe('autopilot')
    expect(seen).toEqual(['autopilot'])
  })

  test('registers exactly one change listener and returns the sync function', () => {
    const sel = fakeSelect('ask')
    const sync = bindModeControl(sel)
    expect(typeof sync).toBe('function')
    expect(sel.listenerCount()).toBe(1)
    expect(sync?.()).toEqual({ mode: 'ask' })
  })
})
})
