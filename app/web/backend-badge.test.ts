import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BACKEND_LABELS, NOT_VERIFIED_LABEL, normalizeBackend as coreNormalize } from '../../packages/core/src/disclosure'
import { backendBadge, normalizeBackend } from './backend-badge.js'

const here = dirname(fileURLToPath(import.meta.url))
const badgeSource = readFileSync(join(here, 'backend-badge.js'), 'utf8')

describe('normalizeBackend', () => {
  test('maps known header values', () => {
    expect(normalizeBackend('workers-ai')).toBe('workers-ai')
    expect(normalizeBackend(' OpenRouter ')).toBe('openrouter')
  })

  test('absent or empty is missing, other values are unknown', () => {
    expect(normalizeBackend(undefined)).toBe('missing')
    expect(normalizeBackend('')).toBe('missing')
    expect(normalizeBackend('openai')).toBe('unknown')
    expect(normalizeBackend('toString')).toBe('unknown')
  })
})

describe('backendBadge', () => {
  test('workers-ai is verified, ok tone, Workers AI label', () => {
    expect(backendBadge('workers-ai')).toEqual({
      backend: 'workers-ai',
      label: 'Workers AI',
      tone: 'ok',
      verified: true,
    })
  })

  test('openrouter is verified with a warn tone', () => {
    const b = backendBadge('openrouter')
    expect(b.label).toBe('OpenRouter')
    expect(b.tone).toBe('warn')
    expect(b.verified).toBe(true)
  })

  test('missing header reads as not verified', () => {
    expect(backendBadge(undefined)).toEqual({
      backend: 'missing',
      label: 'Backend not verified',
      tone: 'warn',
      verified: false,
    })
  })

  test('unknown header reads as not verified', () => {
    const b = backendBadge('something-else')
    expect(b.label).toBe('Backend not verified')
    expect(b.verified).toBe(false)
    expect(b.tone).toBe('warn')
  })

  test('every field is plain text or a primitive', () => {
    for (const header of ['workers-ai', 'openrouter', '', 'x']) {
      const b = backendBadge(header)
      for (const value of Object.values(b)) {
        expect(['string', 'boolean']).toContain(typeof value)
        if (typeof value === 'string') expect(value).not.toMatch(/[<>]/)
      }
    }
  })
})

describe('parity with packages/core/src/disclosure.ts', () => {
  test('labels match the core labels', () => {
    expect(backendBadge('workers-ai').label).toBe(BACKEND_LABELS['workers-ai'])
    expect(backendBadge('openrouter').label).toBe(BACKEND_LABELS.openrouter)
    expect(backendBadge('nope').label).toBe(NOT_VERIFIED_LABEL)
  })

  test('header mapping matches the core mapping for every sample', () => {
    for (const header of [undefined, null, '', '  ', 'workers-ai', 'WORKERS-AI', 'openrouter', 'openai', 'toString']) {
      expect(normalizeBackend(header as string | undefined)).toBe(coreNormalize(header))
    }
  })

  test('the badge module does not build HTML', () => {
    expect(badgeSource).not.toMatch(/innerHTML|insertAdjacentHTML|document\./)
  })
})
