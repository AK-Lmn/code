// Effort selector to max_tokens mapping for the composer (web side). Mirrors the table in
// packages/core/src/policy.ts (EFFORT_TOKENS and MAX_OUTPUT_TOKENS) without importing core, so the
// browser bundle stays plain JS. Pure: no DOM access, no network.

export const EFFORTS = Object.freeze(['low', 'medium', 'high'])

// Keep in step with packages/core/src/policy.ts. The parity test in effort.test.ts reads that file.
export const EFFORT_TOKENS = Object.freeze({ low: 256, medium: 512, high: 1024 })
export const MAX_OUTPUT_TOKENS = 1024

export function isEffort(value) {
  return typeof value === 'string' && EFFORTS.includes(value)
}

// Returns the max_tokens for a known effort level. Unknown values throw, as core does.
export function effortToMaxTokens(effort) {
  if (!isEffort(effort)) throw new TypeError(`unknown effort: ${String(effort)}`)
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(1, Math.floor(EFFORT_TOKENS[effort])))
}
