// Pure provider egress policy (ADR-120, ADR-107). No IO, no globals.
// These are UX guardrails and client-side checks; the gateway caps are the real limits.

export const MAX_OUTPUT_TOKENS = 1024
export type Effort = 'low' | 'medium' | 'high'

export type Result<T = true> = { ok: true; value: T } | { ok: false; reason: string }

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })

// Egress: only https to an exact allowlisted host. No userinfo, no custom port.
export function checkBaseUrl(raw: string, allowedHosts: readonly string[]): Result<URL> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return fail('base URL is not a valid URL')
  }
  if (url.protocol !== 'https:') return fail('base URL must use https')
  if (url.username || url.password) return fail('base URL must not contain credentials')
  if (url.port !== '') return fail('base URL must use the default https port')
  const host = url.hostname.toLowerCase()
  if (!allowedHosts.map((h) => h.toLowerCase()).includes(host)) {
    return fail(`host ${host} is not on the egress allowlist`)
  }
  return ok(url)
}

// No silent fallback: a reply from a different model is an error unless the caller opted in.
export function checkResponseModel(
  requested: string,
  reported: string | undefined,
  allowFallback = false,
): Result<string> {
  if (reported === undefined || reported === '') {
    return fail('reply does not name its model; backend not verified')
  }
  if (reported === requested) return ok(reported)
  if (allowFallback) return ok(reported)
  return fail(`model changed from ${requested} to ${reported}; refusing silent fallback`)
}

// Clamp any explicit max_tokens into [1, 1024]. Non-finite values fall to the minimum.
export function clampMaxTokens(n: number): number {
  if (!Number.isFinite(n)) return 1
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(1, Math.floor(n)))
}

const EFFORT_TOKENS: Record<Effort, number> = { low: 256, medium: 512, high: 1024 }

export function effortToMaxTokens(effort: Effort): number {
  const mapped = EFFORT_TOKENS[effort]
  if (mapped === undefined) throw new TypeError(`unknown effort: ${String(effort)}`)
  return clampMaxTokens(mapped)
}

// Per-task token ceiling. Immutable: charge returns the next state.
export interface Budget {
  readonly ceiling: number
  readonly used: number
}

export function newBudget(ceiling: number): Budget {
  if (!Number.isFinite(ceiling) || ceiling < 0) throw new RangeError('ceiling must be >= 0')
  return { ceiling: Math.floor(ceiling), used: 0 }
}

export function remaining(b: Budget): number {
  return Math.max(0, b.ceiling - b.used)
}

export function charge(b: Budget, tokens: number): Result<Budget> {
  if (!Number.isFinite(tokens) || tokens < 0) return fail('token count must be >= 0')
  // Round up: any fractional token is a whole token spent, so sub-1 charges cannot be free.
  const used = b.used + Math.ceil(tokens)
  if (used > b.ceiling) {
    return fail(`token ceiling ${b.ceiling} exceeded (would reach ${used})`)
  }
  return ok({ ceiling: b.ceiling, used })
}
