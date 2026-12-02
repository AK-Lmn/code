import { expect, test } from 'bun:test'
import { gate, gateCall, type Decision, type Mode, type ToolClass } from './gate'
import { childEnv } from './env'

test('plan mode denies writes and shell', () => {
  expect(gate('write', 'plan')).toBe('deny')
  expect(gate('shell', 'plan')).toBe('deny')
  expect(gate('read', 'plan')).toBe('auto')
})
test('ask mode cards writes and shell, even when tainted', () => {
  expect(gate('write', 'ask', true)).toBe('card')
  expect(gate('shell', 'ask')).toBe('card')
})
test('child env drops HOME and secrets', () => {
  const e = childEnv({ PATH: '/bin', HOME: '/h', FLISK_KEY: 'x' })
  expect(e).toEqual({ PATH: '/bin' })
})

// gateCall table: [label, class, mode, taint, denyResult, expected]
const CALL_TABLE: Array<[string, ToolClass | 'network', Mode, boolean, boolean, Decision]> = [
  ['read, ask, clean', 'read', 'ask', false, false, 'auto'],
  ['read, ask, tainted stays auto', 'read', 'ask', true, false, 'auto'],
  ['read, plan, clean', 'read', 'plan', false, false, 'auto'],
  ['secret-path read denied in ask', 'read', 'ask', false, true, 'deny'],
  ['secret-path read denied in plan', 'read', 'plan', false, true, 'deny'],
  ['secret-path read denied even when tainted', 'read', 'ask', true, true, 'deny'],
  ['write, plan, clean', 'write', 'plan', false, false, 'deny'],
  ['write, plan, tainted', 'write', 'plan', true, false, 'deny'],
  ['write, ask, clean', 'write', 'ask', false, false, 'card'],
  ['write, ask, tainted never auto', 'write', 'ask', true, false, 'card'],
  ['write to deny-listed path (.git) denied in ask', 'write', 'ask', false, true, 'deny'],
  ['shell, plan', 'shell', 'plan', false, false, 'deny'],
  ['shell, ask, tainted never auto', 'shell', 'ask', true, false, 'card'],
  ['unknown class denied in ask', 'network', 'ask', false, false, 'deny'],
  ['unknown class denied in plan', 'network', 'plan', false, false, 'deny'],
]

for (const [label, cls, mode, taint, denied, expected] of CALL_TABLE) {
  test(`gateCall: ${label} -> ${expected}`, () => {
    const call = { name: 'tool', class: cls as ToolClass, resolvedPath: '/proj/file' }
    expect(gateCall(call, mode, taint, denied)).toBe(expected)
  })
}

test('gateCall defaults denyResult to not denied', () => {
  expect(gateCall({ name: 'read_file', class: 'read' }, 'ask', false)).toBe('auto')
  expect(gateCall({ name: 'write_file', class: 'write' }, 'ask', false)).toBe('card')
})
