// Unified best-effort redaction for tool results and command output (ADR-117).
// Masks PEM private key blocks, known token shapes, bearer tokens and exact known keys.
// Every match becomes the fixed marker, so non-secret text is byte-identical and secret length is hidden.
// This is not a control: it only masks shapes it knows about.

export const MARKER = '[redacted]'

const MAX_PASSES = 16

// Shapes never contain '[' or ']', so the marker cannot start or end a shape match.
const SHAPES: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /fi-[A-Za-z0-9_-]{16,}/g,
  /\bsk[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic and Stripe style secret keys
]

// NAME=value and NAME: value pairs whose name says it holds a secret (_PASS, so DB_PASS matches and passage does not). The name stays, the value becomes the marker.
const SECRET_ASSIGN = /(\b[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|_PASS|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Za-z0-9_]*["']?\s*[=:]\s*["']?)[^\s"'&,;]{6,}/gi

const BEARER = /(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function keyPattern(knownKeys: readonly string[]): RegExp | null {
  const keys = knownKeys.map((k) => {
    if (k.length === 0) throw new RangeError('redact: empty known key')
    // A key inside the marker would match the marker itself and never settle.
    // The key is not interpolated: this message can reach model-visible output, and the key is the secret.
    if (MARKER.includes(k)) throw new RangeError('redact: known key is a substring of the marker')
    return k
  })
  if (keys.length === 0) return null
  // Longest first, so a key that contains another key is masked whole.
  keys.sort((a, b) => b.length - a.length)
  return new RegExp(keys.map(escapeRegExp).join('|'), 'g')
}

function redactOnce(text: string, keys: RegExp | null): string {
  let out = keys ? text.replace(keys, MARKER) : text
  for (const shape of SHAPES) out = out.replace(shape, MARKER)
  out = out.replace(SECRET_ASSIGN, (_m, head: string) => head + MARKER)
  return out.replace(BEARER, (_m, prefix: string) => prefix + MARKER)
}

// Repeats until the output no longer changes. A key can span a marker boundary
// (for example key "x[" after "x" was masked), so one pass is not enough for idempotency.
export function redact(text: string, knownKeys: readonly string[] = []): string {
  const keys = keyPattern(knownKeys)
  let out = text
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = redactOnce(out, keys)
    if (next === out) return out
    out = next
  }
  throw new Error('redact: did not converge')
}
