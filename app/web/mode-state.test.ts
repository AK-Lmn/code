import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MODE,
  INVALID_MODE_CODE,
  InvalidModeError,
  MODES,
  assertValid,
  createModeState,
  isValid,
  set,
  toggle,
} from './mode-state.js'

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
