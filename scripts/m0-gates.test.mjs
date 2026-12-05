import { describe, expect, test } from 'bun:test'
import { decideGates, exitCode, formatReport, OWNER_DECISIONS } from './m0-gates.mjs'

const OK = { ok: true, detail: 'ok' }
const BAD = { ok: false, detail: 'bad' }
const green = { tests: OK, hostile: OK, sentinel: OK, budget: OK, inferenceKey: false }
const byId = (rows, id) => rows.find((r) => r.id === id)

describe('decideGates', () => {
  test('all green, no key: G1 and G5 BLOCKED, the rest PASS, exit 0', () => {
    const rows = decideGates(green)
    expect(rows.map((r) => [r.id, r.status])).toEqual([
      ['T', 'PASS'],
      ['G1', 'BLOCKED'],
      ['G2', 'PASS'],
      ['G3', 'PASS'],
      ['G4', 'PASS'],
      ['G5', 'BLOCKED'],
    ])
    expect(exitCode(rows)).toBe(0)
  })

  test('G1 is not BLOCKED once FLISK_INFERENCE_KEY is set; it cannot pass without the spike', () => {
    const rows = decideGates({ ...green, inferenceKey: true })
    expect(byId(rows, 'G1').status).toBe('FAIL')
    expect(exitCode(rows)).toBe(1)
  })

  test('a failing hostile suite fails G2 only', () => {
    const rows = decideGates({ ...green, hostile: BAD })
    expect(byId(rows, 'G2').status).toBe('FAIL')
    expect(byId(rows, 'G3').status).toBe('PASS')
    expect(exitCode(rows)).toBe(1)
  })

  test('a failing sentinel fails G3, and a red budget fails G4', () => {
    expect(byId(decideGates({ ...green, sentinel: BAD }), 'G3').status).toBe('FAIL')
    expect(byId(decideGates({ ...green, budget: BAD }), 'G4').status).toBe('FAIL')
  })

  test('a failing bun test run is a FAIL row', () => {
    const rows = decideGates({ ...green, tests: BAD })
    expect(byId(rows, 'T').status).toBe('FAIL')
    expect(exitCode(rows)).toBe(1)
  })

  test('BLOCKED alone never sets exit 1', () => {
    expect(exitCode(decideGates(green).filter((r) => r.status === 'BLOCKED'))).toBe(0)
  })

  test('G5 lists every owner decision from section 13', () => {
    const g5 = byId(decideGates(green), 'G5')
    expect(g5.detail).toContain(`${OWNER_DECISIONS.length} open`)
    expect(OWNER_DECISIONS).toHaveLength(12)
  })
})

describe('formatReport', () => {
  test('one line per gate and a summary count', () => {
    const text = formatReport(decideGates({ ...green, budget: BAD }))
    const lines = text.split('\n')
    expect(lines).toHaveLength(7)
    expect(lines[4]).toMatch(/^FAIL\s+G4 budget: /)
    expect(lines[6]).toBe('M0 gates: 3 PASS, 1 FAIL, 2 BLOCKED')
  })

  test('the status column is separated from the gate id, even for BLOCKED', () => {
    const lines = formatReport(decideGates(green)).split('\n')
    expect(lines.find((l) => l.startsWith('BLOCKED'))).toMatch(/^BLOCKED G1 /)
    expect(lines.every((l) => !/^(PASS|FAIL|BLOCKED)G/.test(l))).toBe(true)
  })
})
