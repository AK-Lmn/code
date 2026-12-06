// Exhaustive permission matrix: tool class x taint x secret-path (ADR-103, ADR-115). The permission mode is not an
// input (ADR-126): the gate and its refusals are the same in Co-pilot and Autopilot.
// The expected decisions are written out here as an independent oracle, not derived from gate.ts.
import { expect, test } from 'bun:test'
import { gateCall, type Decision, type ToolClass } from './gate'
import { CLEAN, decideCall, TOOLS, type TaintState } from './modes'

const CLASSES: ToolClass[] = ['read', 'write', 'shell']
const TAINTS: TaintState[] = [CLEAN, { tainted: true }]

// Oracle: read is auto; every write/shell reaches the approval step. A denied secret path is denied regardless.
const expected = (cls: ToolClass, denied: boolean): Decision => (denied ? 'deny' : cls === 'read' ? 'auto' : 'card')

test('gateCall matches the oracle for every class x taint x secret-path cell', () => {
  for (const cls of CLASSES) {
    for (const taint of TAINTS) {
      for (const denied of [false, true]) {
        expect([cls, denied, gateCall({ name: 'x', class: cls }, taint.tainted, denied)]).toEqual([cls, denied, expected(cls, denied)])
      }
    }
  }
})

test('decideCall matches the oracle for every real tool x taint, so no write or shell call is ever auto', () => {
  for (const tool of TOOLS) {
    for (const taint of TAINTS) expect([tool.name, decideCall(tool.name, taint)]).toEqual([tool.name, expected(tool.cls, false)])
  }
})

test('an unknown tool name is denied in every taint state', () => {
  for (const taint of TAINTS) expect(decideCall('no_such_tool', taint)).toBe('deny')
})
