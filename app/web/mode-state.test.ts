import { describe, expect, test } from 'bun:test'
import { assertValid, createModeState, DEFAULT_MODE, INVALID_MODE_CODE, InvalidModeError, isValid, MODES, set, toggle } from './mode-state.js'
import { bindModeControl, readMode, toggleModeControl, writeMode } from './mode-control.js'

describe('modes', () => {
  test('offers plan and ask only, with plan as the default', () => {
    expect(MODES).toEqual(['plan', 'ask'])
    expect(DEFAULT_MODE).toBe('plan')
    expect(Object.isFrozen(MODES)).toBe(true)
  })

  test('autonomous is not a valid mode (ADR-115 undecided)', () => {
    expect(isValid('autonomous')).toBe(false)
    expect(() => createModeState('autonomous')).toThrow(InvalidModeError)
  })

  test('isValid accepts only the exact strings', () => {
    expect(isValid('plan')).toBe(true)
    expect(isValid('ask')).toBe(true)
    expect(isValid('Plan')).toBe(false)
    expect(isValid(' ask')).toBe(false)
    expect(isValid(undefined)).toBe(false)
    expect(isValid(null)).toBe(false)
    expect(isValid(1)).toBe(false)
  })

  test('assertValid returns the mode or throws', () => {
    expect(assertValid('ask')).toBe('ask')
    expect(() => assertValid('run')).toThrow(InvalidModeError)
  })
})

describe('createModeState', () => {
  test('defaults to plan and is frozen', () => {
    const s = createModeState()
    expect(s).toEqual({ mode: 'plan' })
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
  test('flips plan to ask and back', () => {
    const a = createModeState('plan')
    const b = toggle(a)
    expect(b.mode).toBe('ask')
    expect(toggle(b).mode).toBe('plan')
  })

  test('does not mutate the input and returns a new frozen object', () => {
    const a = createModeState('plan')
    const b = toggle(a)
    expect(a.mode).toBe('plan')
    expect(b).not.toBe(a)
    expect(Object.isFrozen(b)).toBe(true)
  })

  test('throws on a corrupt input state', () => {
    expect(() => toggle({ mode: 'autonomous' })).toThrow(InvalidModeError)
    expect(() => toggle(undefined)).toThrow(InvalidModeError)
  })
})

describe('set', () => {
  test('returns a new state with the given mode', () => {
    const a = createModeState('plan')
    const b = set(a, 'ask')
    expect(b.mode).toBe('ask')
    expect(a.mode).toBe('plan')
    expect(set(b, 'ask')).toEqual({ mode: 'ask' })
  })

  test('rejects an invalid target mode and leaves state unchanged', () => {
    const a = createModeState('ask')
    expect(() => set(a, 'autonomous')).toThrow(InvalidModeError)
    expect(a.mode).toBe('ask')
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
    const s = readMode(fakeSelect('ask'))
    expect(s).toEqual({ mode: 'ask' })
    expect(Object.isFrozen(s)).toBe(true)
  })

  test('falls back to plan for an invalid value', () => {
    expect(readMode(fakeSelect('autonomous')).mode).toBe('plan')
    expect(readMode(fakeSelect('')).mode).toBe('plan')
  })

  test('falls back to plan when there is no select', () => {
    expect(readMode(null).mode).toBe('plan')
    expect(readMode(undefined).mode).toBe('plan')
  })
})

describe('writeMode', () => {
  test('sets the select value to the state mode', () => {
    const sel = fakeSelect('plan')
    writeMode(sel, { mode: 'ask' })
    expect(sel.value).toBe('ask')
  })

  test('ignores a missing select', () => {
    expect(() => writeMode(null, { mode: 'ask' })).not.toThrow()
  })
})

describe('toggleModeControl', () => {
  test('flips the select from plan to ask and back, and returns the new state', () => {
    const sel = fakeSelect('plan')
    expect(toggleModeControl(sel)).toEqual({ mode: 'ask' })
    expect(sel.value).toBe('ask')
    expect(toggleModeControl(sel)).toEqual({ mode: 'plan' })
    expect(sel.value).toBe('plan')
  })

  test('an invalid select value becomes plan first, then toggles to ask', () => {
    const sel = fakeSelect('bogus')
    expect(toggleModeControl(sel).mode).toBe('ask')
    expect(sel.value).toBe('ask')
  })
})

describe('bindModeControl', () => {
  test('returns null and does nothing without a select', () => {
    expect(bindModeControl(null)).toBeNull()
    expect(bindModeControl(undefined)).toBeNull()
  })

  test('on change, normalizes an invalid value to plan and reports the state', () => {
    const sel = fakeSelect('nope')
    const seen: string[] = []
    bindModeControl(sel, (s: { mode: string }) => seen.push(s.mode))
    sel.fire()
    expect(sel.value).toBe('plan')
    expect(seen).toEqual(['plan'])
  })

  test('on change, reports a valid value unchanged', () => {
    const sel = fakeSelect('ask')
    const seen: string[] = []
    bindModeControl(sel, (s: { mode: string }) => seen.push(s.mode))
    sel.fire()
    expect(sel.value).toBe('ask')
    expect(seen).toEqual(['ask'])
  })

  test('registers exactly one change listener and returns the sync function', () => {
    const sel = fakeSelect('plan')
    const sync = bindModeControl(sel)
    expect(typeof sync).toBe('function')
    expect(sel.listenerCount()).toBe(1)
    expect(sync?.()).toEqual({ mode: 'plan' })
  })
})
})
