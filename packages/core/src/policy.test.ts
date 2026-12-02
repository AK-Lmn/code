import { describe, expect, test } from 'bun:test'
import {
  charge,
  checkBaseUrl,
  checkResponseModel,
  clampMaxTokens,
  effortToMaxTokens,
  newBudget,
  remaining,
  type Effort,
} from './policy'

const HOSTS = ['inference.flisk.si']

describe('checkBaseUrl', () => {
  test('accepts an allowlisted https host', () => {
    const r = checkBaseUrl('https://inference.flisk.si/v1', HOSTS)
    expect(r.ok).toBe(true)
  })

  test('host match is case-insensitive', () => {
    expect(checkBaseUrl('https://INFERENCE.flisk.si', HOSTS).ok).toBe(true)
  })

  test.each([
    ['http://inference.flisk.si', 'https'],
    ['ftp://inference.flisk.si', 'https'],
    ['https://openrouter.ai/api', 'allowlist'],
    ['https://inference.flisk.si.evil.test', 'allowlist'],
    ['https://evil.test/inference.flisk.si', 'allowlist'],
    ['https://user:pw@inference.flisk.si', 'credentials'],
    ['https://inference.flisk.si:8443', 'default https port'],
    ['not a url', 'not a valid URL'],
  ])('rejects %s', (raw, why) => {
    const r = checkBaseUrl(raw, HOSTS)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain(why)
  })
})

describe('checkResponseModel', () => {
  test('accepts the same model', () => {
    expect(checkResponseModel('mistral-small', 'mistral-small')).toEqual({
      ok: true,
      value: 'mistral-small',
    })
  })

  test('rejects a different model by default (no silent fallback)', () => {
    const r = checkResponseModel('mistral-small', 'openrouter/llama')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('refusing silent fallback')
  })

  test('accepts a different model only when fallback is explicitly allowed', () => {
    const r = checkResponseModel('mistral-small', 'fallback-model', true)
    expect(r.ok).toBe(true)
  })

  test('rejects a reply that names no model (backend not verified)', () => {
    expect(checkResponseModel('mistral-small', undefined).ok).toBe(false)
    expect(checkResponseModel('mistral-small', '').ok).toBe(false)
  })
})

describe('max_tokens', () => {
  test.each([
    [0, 1],
    [-5, 1],
    [1, 1],
    [300, 300],
    [1024, 1024],
    [4096, 1024],
    [Number.NaN, 1],
    [Number.POSITIVE_INFINITY, 1],
    [512.9, 512],
  ])('clampMaxTokens(%p) = %p', (input, want) => {
    expect(clampMaxTokens(input)).toBe(want)
  })

  test.each([
    ['low', 256],
    ['medium', 512],
    ['high', 1024],
  ] as [Effort, number][])('effort %s maps to %p', (effort, want) => {
    expect(effortToMaxTokens(effort)).toBe(want)
  })

  test('every effort stays within 1..1024', () => {
    for (const e of ['low', 'medium', 'high'] as Effort[]) {
      const n = effortToMaxTokens(e)
      expect(n).toBeGreaterThanOrEqual(1)
      expect(n).toBeLessThanOrEqual(1024)
    }
  })

  test('unknown effort throws', () => {
    expect(() => effortToMaxTokens('max' as Effort)).toThrow(TypeError)
  })
})

describe('token ceiling', () => {
  test('charges accumulate and report remaining', () => {
    let b = newBudget(1000)
    const r1 = charge(b, 400)
    expect(r1.ok).toBe(true)
    if (!r1.ok) return
    b = r1.value
    expect(remaining(b)).toBe(600)
    const r2 = charge(b, 600)
    expect(r2.ok).toBe(true)
    if (r2.ok) expect(remaining(r2.value)).toBe(0)
  })

  test('a charge that exceeds the ceiling is refused and the old state is kept', () => {
    const b = newBudget(100)
    const r = charge(b, 101)
    expect(r.ok).toBe(false)
    expect(b.used).toBe(0)
    expect(remaining(b)).toBe(100)
  })

  test('is immutable: charge does not mutate the input budget', () => {
    const b = newBudget(50)
    charge(b, 10)
    expect(b.used).toBe(0)
  })

  test('rejects negative or non-finite charges', () => {
    const b = newBudget(50)
    expect(charge(b, -1).ok).toBe(false)
    expect(charge(b, Number.NaN).ok).toBe(false)
  })

  test('zero ceiling refuses any positive spend and accepts zero', () => {
    const b = newBudget(0)
    expect(charge(b, 1).ok).toBe(false)
    expect(charge(b, 0).ok).toBe(true)
  })

  test('a fractional charge counts as a whole token (rounds up)', () => {
    const r = charge(newBudget(10), 0.5)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.used).toBe(1)
  })

  test('repeated fractional charges cannot bypass the ceiling', () => {
    let b = newBudget(10)
    let refused = false
    for (let i = 0; i < 1000; i++) {
      const r = charge(b, 0.9)
      if (!r.ok) {
        refused = true
        break
      }
      b = r.value
    }
    expect(refused).toBe(true)
    expect(b.used).toBeLessThanOrEqual(b.ceiling)
  })

  test('invalid ceiling throws', () => {
    expect(() => newBudget(-1)).toThrow(RangeError)
    expect(() => newBudget(Number.NaN)).toThrow(RangeError)
  })
})
