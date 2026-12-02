// Tool output truncation (backlog 7). Pure: no IO, no globals. Keeps the first capBytes of UTF-8 text,
// never splitting a multi-byte character, and appends a fixed marker that reports the dropped byte count.
// Token accounting reuses Budget and charge from policy.ts; no second counter is introduced.
import { charge, remaining, type Budget, type Result } from '../policy'

export const BYTES_PER_TOKEN = 4

export interface Truncated {
  readonly text: string
  readonly truncated: boolean
  readonly droppedBytes: number
}

export interface Fitted extends Truncated {
  readonly budget: Budget
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8')

export const markerFor = (droppedBytes: number): string => `\n[output truncated: ${droppedBytes} bytes dropped]`

export function truncateOutput(text: string, capBytes: number): Truncated {
  if (!Number.isInteger(capBytes) || capBytes < 0) throw new RangeError('capBytes must be an integer >= 0')
  const bytes = encoder.encode(text)
  if (bytes.length <= capBytes) return { text, truncated: false, droppedBytes: 0 }

  // Back off while the first dropped byte is a UTF-8 continuation byte, so no character is split.
  let end = capBytes
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--

  const droppedBytes = bytes.length - end
  return { text: decoder.decode(bytes.subarray(0, end)) + markerFor(droppedBytes), truncated: true, droppedBytes }
}

export function estimateTokens(text: string): number {
  return Math.ceil(encoder.encode(text).length / BYTES_PER_TOKEN)
}

// Charges the estimated tokens of a whole text against the task ceiling.
export function chargeText(b: Budget, text: string): Result<Budget> {
  return charge(b, estimateTokens(text))
}

// Truncates to the lesser of capBytes and what the task has left, then charges the kept bytes.
// The charge is an upper bound (the marker is not counted), so it never exceeds the remaining ceiling.
export function fitToBudget(b: Budget, text: string, capBytes: number): Result<Fitted> {
  const cap = Math.min(capBytes, remaining(b) * BYTES_PER_TOKEN)
  const truncated = truncateOutput(text, cap)
  const kept = Math.min(encoder.encode(text).length, cap)
  const next = charge(b, Math.ceil(kept / BYTES_PER_TOKEN))
  if (!next.ok) return next
  return { ok: true, value: { ...truncated, budget: next.value } }
}
