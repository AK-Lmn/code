import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BACKEND_LABELS, normalizeBackend as coreNormalize, NOT_VERIFIED_LABEL } from '../../packages/core/src/disclosure'
import { backendBadge, normalizeBackend } from './backend-badge.js'
import { BADGE_ID, mountBackendBadge, PENDING_TEXT, renderBackendBadge, renderPendingBadge } from './backend-badge-mount.js'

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

describe('backend badge mount', () => {
const here = dirname(fileURLToPath(import.meta.url))
const mountSource = readFileSync(join(here, 'backend-badge-mount.js'), 'utf8')
const html = readFileSync(join(here, 'index.html'), 'utf8')

type FakeEl = { textContent: string; className: string; dataset: Record<string, string> }

function fakeEl(): FakeEl {
  return { textContent: '', className: '', dataset: {} }
}

function fakeRoot(el: FakeEl | null) {
  return {
    getElementById: (id: string) => (el && id === BADGE_ID ? el : null),
  }
}

describe('renderPendingBadge', () => {
  test('shows the pre-header warning text', () => {
    const el = fakeEl()
    expect(renderPendingBadge(el)).toBe(true)
    expect(el.textContent).toBe('may fall back to third-party models')
    expect(el.className).toBe('backend-badge warn')
    expect(el.dataset.backend).toBe('pending')
  })

  test('a missing element is a no-op', () => {
    expect(renderPendingBadge(null)).toBe(false)
  })
})

describe('renderBackendBadge', () => {
  test('workers-ai renders the Workers AI label with the ok tone', () => {
    const el = fakeEl()
    renderBackendBadge(el, 'workers-ai')
    expect(el.textContent).toBe('Workers AI')
    expect(el.className).toBe('backend-badge ok')
    expect(el.dataset.backend).toBe('workers-ai')
  })

  test('openrouter renders the OpenRouter label with the warn tone', () => {
    const el = fakeEl()
    renderBackendBadge(el, 'OpenRouter')
    expect(el.textContent).toBe('OpenRouter')
    expect(el.className).toBe('backend-badge warn')
    expect(el.dataset.backend).toBe('openrouter')
  })

  test('an empty header reads as not verified', () => {
    const el = fakeEl()
    renderBackendBadge(el, '')
    expect(el.textContent).toBe('Backend not verified')
    expect(el.dataset.backend).toBe('missing')
  })

  test('an unknown header reads as not verified', () => {
    const el = fakeEl()
    renderBackendBadge(el, 'openai')
    expect(el.textContent).toBe('Backend not verified')
    expect(el.className).toBe('backend-badge warn')
  })

  test('markup in a header is shown as text, never parsed', () => {
    const el = fakeEl()
    renderBackendBadge(el, '<img src=x onerror=alert(1)>')
    expect(el.textContent).toBe('Backend not verified')
    expect(el.textContent).not.toMatch(/[<>]/)
  })

  test('a missing element is a no-op', () => {
    expect(renderBackendBadge(null, 'workers-ai')).toBe(false)
  })
})

describe('mountBackendBadge', () => {
  test('before any header is seen, the pending text shows', () => {
    const el = fakeEl()
    expect(mountBackendBadge(fakeRoot(el), undefined)).toBe(el)
    expect(el.textContent).toBe(PENDING_TEXT)
  })

  test('once a header is seen, the badge reflects it', () => {
    const el = fakeEl()
    mountBackendBadge(fakeRoot(el), undefined)
    mountBackendBadge(fakeRoot(el), 'workers-ai')
    expect(el.textContent).toBe('Workers AI')
    expect(el.className).toBe('backend-badge ok')
  })

  test('returns null when the page has no badge element', () => {
    expect(mountBackendBadge(fakeRoot(null), 'workers-ai')).toBeNull()
  })

  test('returns null for a root without getElementById', () => {
    expect(mountBackendBadge(undefined, 'workers-ai')).toBeNull()
    expect(mountBackendBadge({}, 'workers-ai')).toBeNull()
  })
})

describe('index.html wiring', () => {
  test('the page has one backend badge span', () => {
    const matches = html.match(/<span id="backend-badge"[^>]*>/g) ?? []
    expect(matches.length).toBe(1)
  })

  test('the badge sits in the composer row, next to the model select', () => {
    const row = html.slice(html.indexOf('class="composer-row"'), html.indexOf('id="send"'))
    expect(row).toContain('id="model"')
    expect(row).toContain('id="backend-badge"')
    expect(row.indexOf('id="model"')).toBeLessThan(row.indexOf('id="backend-badge"'))
  })

  test('the static HTML starts in the pending state', () => {
    expect(html).toContain(`>${PENDING_TEXT}</span>`)
    expect(html).toContain('class="backend-badge warn"')
  })
})

describe('mount module safety', () => {
  test('does not build HTML or touch the document directly', () => {
    expect(mountSource).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.|eval\(/)
  })
})
})
