import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EFFORTS, EFFORT_TOKENS, MAX_OUTPUT_TOKENS, effortToMaxTokens, isEffort } from './effort.js'
import { sendMessage } from './api.js'

const here = dirname(fileURLToPath(import.meta.url))
const policySource = readFileSync(join(here, '..', '..', 'packages', 'core', 'src', 'policy.ts'), 'utf8')

type Seen = { url: string; init: RequestInit }

function fakeFetch() {
  const seen: Seen[] = []
  const impl = async (url: string | URL | Request, init: RequestInit = {}) => {
    seen.push({ url: String(url), init })
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }
  return { impl: impl as unknown as typeof fetch, seen }
}

describe('effortToMaxTokens', () => {
  test('low maps to 256', () => {
    expect(effortToMaxTokens('low')).toBe(256)
  })

  test('medium maps to 512', () => {
    expect(effortToMaxTokens('medium')).toBe(512)
  })

  test('high maps to 1024', () => {
    expect(effortToMaxTokens('high')).toBe(1024)
  })

  test('unknown values are rejected with a TypeError', () => {
    expect(() => effortToMaxTokens('extreme')).toThrow(TypeError)
    expect(() => effortToMaxTokens('')).toThrow(TypeError)
    expect(() => effortToMaxTokens(undefined as unknown as string)).toThrow(TypeError)
  })

  test('prototype keys are not treated as efforts', () => {
    expect(() => effortToMaxTokens('toString')).toThrow(TypeError)
    expect(() => effortToMaxTokens('__proto__')).toThrow(TypeError)
    expect(() => effortToMaxTokens('constructor')).toThrow(TypeError)
  })

  test('never exceeds the output cap', () => {
    for (const effort of EFFORTS) {
      expect(effortToMaxTokens(effort)).toBeLessThanOrEqual(MAX_OUTPUT_TOKENS)
    }
  })
})

describe('EFFORTS and isEffort', () => {
  test('lists the three levels in order', () => {
    expect([...EFFORTS]).toEqual(['low', 'medium', 'high'])
  })

  test('accepts only the listed levels', () => {
    expect(isEffort('low')).toBe(true)
    expect(isEffort('medium')).toBe(true)
    expect(isEffort('high')).toBe(true)
    expect(isEffort('max')).toBe(false)
    expect(isEffort(null)).toBe(false)
    expect(isEffort(512)).toBe(false)
  })

  test('the table covers every listed effort and nothing else', () => {
    expect(Object.keys(EFFORT_TOKENS).sort()).toEqual([...EFFORTS].sort())
  })
})

describe('parity with packages/core/src/policy.ts', () => {
  test('the EFFORT_TOKENS table matches core', () => {
    const match = policySource.match(/EFFORT_TOKENS[^=]*=\s*\{([^}]*)\}/)
    expect(match).not.toBeNull()
    const core: Record<string, number> = {}
    for (const [, key, value] of (match?.[1] ?? '').matchAll(/(\w+)\s*:\s*(\d+)/g)) {
      core[key] = Number(value)
    }
    expect(core).toEqual({ low: 256, medium: 512, high: 1024 })
    expect(core).toEqual({ ...EFFORT_TOKENS })
  })

  test('MAX_OUTPUT_TOKENS matches core', () => {
    const match = policySource.match(/MAX_OUTPUT_TOKENS\s*=\s*(\d+)/)
    expect(Number(match?.[1])).toBe(MAX_OUTPUT_TOKENS)
  })

  test('every mapped value matches the core function output', () => {
    expect(effortToMaxTokens('low')).toBe(EFFORT_TOKENS.low)
    expect(effortToMaxTokens('medium')).toBe(EFFORT_TOKENS.medium)
    expect(effortToMaxTokens('high')).toBe(EFFORT_TOKENS.high)
  })
})

describe('sendMessage effort field', () => {
  test('sends effort in the body when given', async () => {
    const { impl, seen } = fakeFetch()
    await sendMessage(impl, 't', 'hello', 'high')
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ content: 'hello', effort: 'high' })
  })

  test('omits effort from the body when not given', async () => {
    const { impl, seen } = fakeFetch()
    await sendMessage(impl, 't', 'hello')
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ content: 'hello' })
  })

  test('the body carries no key or secret field', async () => {
    const { impl, seen } = fakeFetch()
    await sendMessage(impl, 't', 'hello', 'low')
    const body = JSON.parse(String(seen[0].init.body)) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['content', 'effort'])
    expect(JSON.stringify(body)).not.toMatch(/key|token|secret|auth/i)
  })
})
