// Exhaustive permission matrix: mode x tool class x taint x secret-path (ADR-103, ADR-104, ADR-115).
// The expected decisions are written out here as an independent oracle, not derived from gate.ts.
import { expect, test } from 'bun:test'
import { gateCall, type Decision, type Mode, type ToolClass } from './gate'
import { CLEAN, decideCall, schemasFor, TOOLS, type TaintState } from './modes'

const MODES: Mode[] = ['plan', 'ask']
const CLASSES: ToolClass[] = ['read', 'write', 'shell']
const TAINTS: TaintState[] = [CLEAN, { tainted: true }]
const TAINT_NAMES = ['clean', 'tainted']

// Oracle: read is auto; plan never runs or cards a write/shell; ask cards every write/shell.
// A denied secret path is denied regardless of class, mode or taint.
function expected(cls: ToolClass, mode: Mode, denied: boolean): Decision {
  if (denied) return 'deny'
  if (cls === 'read') return 'auto'
  return mode === 'plan' ? 'deny' : 'card'
}

test('gateCall matches the oracle for every mode x class x taint x secret-path cell', () => {
  let cells = 0
  for (const mode of MODES) {
    for (const cls of CLASSES) {
      for (const [i, taint] of TAINTS.entries()) {
        for (const denied of [false, true]) {
          const got = gateCall({ name: 'x', class: cls }, mode, taint.tainted, denied)
          expect({ mode, cls, taint: TAINT_NAMES[i], denied, got })
            .toEqual({ mode, cls, taint: TAINT_NAMES[i], denied, got: expected(cls, mode, denied) })
          cells++
        }
      }
    }
  }
  expect(cells).toBe(24)
})

test('decideCall matches the oracle for every real tool x mode x taint', () => {
  let cells = 0
  for (const tool of TOOLS) {
    for (const mode of MODES) {
      for (const [i, taint] of TAINTS.entries()) {
        const got = decideCall(tool.name, mode, taint)
        expect({ tool: tool.name, mode, taint: TAINT_NAMES[i], got })
          .toEqual({ tool: tool.name, mode, taint: TAINT_NAMES[i], got: expected(tool.cls, mode, false) })
        cells++
      }
    }
  }
  expect(cells).toBe(TOOLS.length * 2 * 2)
})

test('plan never exposes or auto-runs a write or shell tool, clean or tainted', () => {
  const exposed = new Set(schemasFor('plan').map((s) => s.name))
  for (const tool of TOOLS.filter((t) => t.cls !== 'read')) {
    expect(exposed.has(tool.name)).toBe(false)
    for (const taint of TAINTS) expect(decideCall(tool.name, 'plan', taint)).toBe('deny')
  }
})

test('ask cards every write and shell call, clean or tainted, and never auto-runs it', () => {
  for (const tool of TOOLS.filter((t) => t.cls !== 'read')) {
    for (const taint of TAINTS) {
      const d = decideCall(tool.name, 'ask', taint)
      expect(d).toBe('card')
      expect(d).not.toBe('auto')
    }
  }
})

test('a tainted call is never auto unless it is a read', () => {
  for (const mode of MODES) {
    for (const tool of TOOLS) {
      const d = decideCall(tool.name, mode, { tainted: true })
      if (tool.cls === 'read') expect(d).toBe('auto')
      else expect(d).not.toBe('auto')
    }
  }
})

test('no non-read decision is auto in any cell of the matrix', () => {
  for (const mode of MODES) {
    for (const cls of CLASSES.filter((c) => c !== 'read')) {
      for (const taint of TAINTS) {
        expect(gateCall({ name: 'x', class: cls }, mode, taint.tainted)).not.toBe('auto')
        expect(gateCall({ name: 'x', class: cls }, mode, taint.tainted, true)).toBe('deny')
      }
    }
  }
})

test('an unknown tool name is denied in every mode and taint state', () => {
  for (const mode of MODES) for (const taint of TAINTS) expect(decideCall('no_such_tool', mode, taint)).toBe('deny')
})
