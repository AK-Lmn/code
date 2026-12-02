import { describe, expect, test } from 'bun:test'
import { newBudget, remaining } from '../policy'
import { chargeText, estimateTokens, fitToBudget, markerFor, truncateOutput } from './truncate'

const enc = (s: string) => new TextEncoder().encode(s).length

describe('truncateOutput', () => {
  test('text within the cap is returned unchanged', () => {
    expect(truncateOutput('hello', 5)).toEqual({ text: 'hello', truncated: false, droppedBytes: 0 })
    expect(truncateOutput('', 0)).toEqual({ text: '', truncated: false, droppedBytes: 0 })
  })

  test('keeps the first capBytes and appends the marker with the dropped count', () => {
    const r = truncateOutput('abcdefghij', 4)
    expect(r.text).toBe('abcd' + markerFor(6))
    expect(r).toMatchObject({ truncated: true, droppedBytes: 6 })
    expect(r.text).toContain('6 bytes dropped')
  })

  test('never splits a multi-byte character at the cut', () => {
    // 'é' is 2 bytes; a cap of 1 would split it, so only the prefix before it is kept.
    const r = truncateOutput('é€', 1)
    expect(r.text.startsWith('\n[')).toBe(true)
    expect(r.droppedBytes).toBe(enc('é€'))
    const kept = truncateOutput('a€', 2)
    expect(kept.text).toBe('a' + markerFor(3))
  })

  test('dropped bytes equal the original byte length minus the kept prefix', () => {
    const text = 'ü'.repeat(10) // 20 bytes
    const r = truncateOutput(text, 7) // 7 lands mid-character; keep 6 bytes = 3 chars
    expect(r.droppedBytes).toBe(14)
    expect(r.text).toBe('üüü' + markerFor(14))
  })

  test('rejects a negative or non-integer cap', () => {
    expect(() => truncateOutput('x', -1)).toThrow(RangeError)
    expect(() => truncateOutput('x', 1.5)).toThrow(RangeError)
  })
})

describe('token accounting', () => {
  test('estimateTokens rounds up bytes per token', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('abcde')).toBe(2)
  })

  test('chargeText charges against the ceiling and refuses an overrun', () => {
    const r = chargeText(newBudget(3), 'abcdefgh') // 2 tokens
    expect(r.ok && r.value.used).toBe(2)
    expect(chargeText(newBudget(1), 'abcdefgh').ok).toBe(false)
  })

  test('fitToBudget caps output to what the task has left', () => {
    const b = newBudget(2) // 8 bytes left
    const r = fitToBudget(b, 'x'.repeat(20), 100)
    if (!r.ok) throw new Error('expected ok')
    expect(r.value.droppedBytes).toBe(12)
    expect(r.value.budget.used).toBe(2)
    expect(remaining(r.value.budget)).toBe(0)
  })

  test('fitToBudget with no budget left keeps only the marker', () => {
    const r = fitToBudget(newBudget(0), 'abc', 10)
    if (!r.ok) throw new Error('expected ok')
    expect(r.value.text).toBe(markerFor(3))
    expect(r.value.budget.used).toBe(0)
  })
})
