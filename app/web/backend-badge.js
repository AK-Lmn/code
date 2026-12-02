// Backend badge view-model (ADR-120). Pure: no DOM access and no HTML strings. Takes the backend header value
// from /v1/messages and returns plain text and a tone, which the page renders with textContent.
// Keep the labels and the header mapping in step with packages/core/src/disclosure.ts. The parity test in
// backend-badge.test.ts reads that file.
const LABELS = Object.freeze({ 'workers-ai': 'Workers AI', openrouter: 'OpenRouter' })
const NOT_VERIFIED = 'Backend not verified'
const KNOWN = Object.keys(LABELS)

// Absent or empty header is 'missing'. Any other unrecognised value is 'unknown'.
export function normalizeBackend(header) {
  if (typeof header !== 'string' || header.trim() === '') return 'missing'
  const value = header.trim().toLowerCase()
  return KNOWN.includes(value) ? value : 'unknown'
}

// Returns { backend, label, tone, verified }. Workers AI is the only ok tone. OpenRouter is third-party, so it
// is a warning; a missing or unknown backend is also a warning and reads as not verified.
export function backendBadge(header) {
  const backend = normalizeBackend(header)
  const verified = backend in LABELS
  return {
    backend,
    label: verified ? LABELS[backend] : NOT_VERIFIED,
    tone: backend === 'workers-ai' ? 'ok' : 'warn',
    verified,
  }
}
