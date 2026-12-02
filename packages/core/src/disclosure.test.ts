import { describe, expect, test } from 'bun:test'
import {
  BACKENDS,
  FALLBACK_LINE,
  GATEWAY_LINE,
  buildDisclosure,
  normalizeBackend,
  normalizeModel,
} from './disclosure'

const MODEL = 'mistral-small-3.1-24b'

describe('normalizeBackend', () => {
  test('known header values map to their backend', () => {
    expect(normalizeBackend('workers-ai')).toBe('workers-ai')
    expect(normalizeBackend('openrouter')).toBe('openrouter')
  })

  test('case and surrounding spaces are ignored', () => {
    expect(normalizeBackend('  Workers-AI ')).toBe('workers-ai')
  })

  test('absent or empty header is missing', () => {
    expect(normalizeBackend(undefined)).toBe('missing')
    expect(normalizeBackend(null)).toBe('missing')
    expect(normalizeBackend('')).toBe('missing')
    expect(normalizeBackend('   ')).toBe('missing')
  })

  test('any other value is unknown', () => {
    expect(normalizeBackend('openai')).toBe('unknown')
    expect(normalizeBackend(42)).toBe('missing')
    expect(BACKENDS).toEqual(['workers-ai', 'openrouter'])
  })
})

describe('normalizeModel', () => {
  test('trims strings and rejects non-strings', () => {
    expect(normalizeModel(`  ${MODEL} `)).toBe(MODEL)
    expect(normalizeModel(undefined)).toBe('')
  })
})

describe('buildDisclosure: workers-ai backend', () => {
  const d = buildDisclosure({ model: MODEL, backendHeader: 'workers-ai', acknowledged: true })

  test('is verified with ok tone', () => {
    expect(d.backend).toBe('workers-ai')
    expect(d.verified).toBe(true)
    expect(d.tone).toBe('ok')
  })

  test('does not name OpenRouter when fallback is not possible', () => {
    expect(d.namesOpenRouter).toBe(false)
    expect(d.lines.join(' ')).not.toContain('OpenRouter')
  })

  test('first line says what leaves the machine, second names the model and backend', () => {
    expect(d.lines[0]).toBe(GATEWAY_LINE)
    expect(d.lines[1]).toBe(`Model ${MODEL} was served by Workers AI.`)
    expect(d.lines).toHaveLength(2)
  })
})

describe('buildDisclosure: openrouter backend', () => {
  test('names OpenRouter as a third-party router and warns', () => {
    const d = buildDisclosure({ model: MODEL, backendHeader: 'openrouter', acknowledged: true })
    expect(d.verified).toBe(true)
    expect(d.namesOpenRouter).toBe(true)
    expect(d.tone).toBe('warn')
    expect(d.lines[1]).toBe(`Model ${MODEL} was served by OpenRouter, a third-party router.`)
    expect(d.lines).not.toContain(FALLBACK_LINE)
  })
})

describe('buildDisclosure: not verified', () => {
  test('missing header is not verified and does not claim Workers AI served it', () => {
    const d = buildDisclosure({ model: MODEL, backendHeader: undefined, acknowledged: true })
    expect(d.backend).toBe('missing')
    expect(d.verified).toBe(false)
    expect(d.tone).toBe('warn')
    expect(d.lines[1]).toContain('not verified')
    expect(d.lines[1]).not.toContain('was served by Workers AI')
  })

  test('unknown header is not verified', () => {
    const d = buildDisclosure({ model: MODEL, backendHeader: 'something-new', acknowledged: true })
    expect(d.backend).toBe('unknown')
    expect(d.verified).toBe(false)
    expect(d.lines[1]).toContain('Backend not verified')
  })
})

describe('buildDisclosure: fallback named only when possible', () => {
  test('operator says fallback is possible: OpenRouter is named with the fallback line', () => {
    const d = buildDisclosure({
      model: MODEL,
      backendHeader: 'workers-ai',
      acknowledged: true,
      fallbackPossible: true,
    })
    expect(d.namesOpenRouter).toBe(true)
    expect(d.lines).toEqual([GATEWAY_LINE, `Model ${MODEL} was served by Workers AI.`, FALLBACK_LINE])
  })

  test('fallback line is not repeated when OpenRouter already served the answer', () => {
    const d = buildDisclosure({
      model: MODEL,
      backendHeader: 'openrouter',
      acknowledged: true,
      fallbackPossible: true,
    })
    expect(d.lines).not.toContain(FALLBACK_LINE)
  })
})

describe('buildDisclosure: first run and acknowledgement', () => {
  test('unacknowledged user needs acknowledgement', () => {
    const d = buildDisclosure({ model: MODEL, backendHeader: 'workers-ai', acknowledged: false })
    expect(d.needsAcknowledgement).toBe(true)
  })

  test('acknowledged user does not', () => {
    const d = buildDisclosure({ model: MODEL, backendHeader: 'workers-ai', acknowledged: true })
    expect(d.needsAcknowledgement).toBe(false)
  })

  test('first run with no lastSeen does not set showAgain', () => {
    const d = buildDisclosure({ model: MODEL, backendHeader: 'workers-ai', acknowledged: false, lastSeen: null })
    expect(d.showAgain).toBe(false)
  })
})

describe('buildDisclosure: showAgain on model or backend change', () => {
  const base = { model: MODEL, backendHeader: 'workers-ai', acknowledged: true }

  test('same model and backend: no repeat', () => {
    const d = buildDisclosure({ ...base, lastSeen: { model: MODEL, backend: 'workers-ai' } })
    expect(d.showAgain).toBe(false)
  })

  test('model changed: show again', () => {
    const d = buildDisclosure({ ...base, lastSeen: { model: 'other-model', backend: 'workers-ai' } })
    expect(d.showAgain).toBe(true)
  })

  test('backend changed to openrouter: show again', () => {
    const d = buildDisclosure({
      ...base,
      backendHeader: 'openrouter',
      lastSeen: { model: MODEL, backend: 'workers-ai' },
    })
    expect(d.showAgain).toBe(true)
  })

  test('model id differing only by surrounding spaces is the same model', () => {
    const d = buildDisclosure({ ...base, model: ` ${MODEL} `, lastSeen: { model: MODEL, backend: 'workers-ai' } })
    expect(d.showAgain).toBe(false)
  })

  test('header case differences are the same backend', () => {
    const d = buildDisclosure({ ...base, backendHeader: 'WORKERS-AI', lastSeen: { model: MODEL, backend: 'workers-ai' } })
    expect(d.showAgain).toBe(false)
  })
})
