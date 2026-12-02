import { describe, expect, test } from 'bun:test'
import {
  REQUIRED_CAPS,
  checkBudget,
  checkKeyFile,
  checkPort,
  exitCodeFor,
  formatReport,
  parseDoctorArgs,
  runDoctor,
  type Check,
  type DoctorDeps,
} from './doctor'

const GOOD_BUDGET = JSON.stringify({
  packageJsonMax: 3,
  patches: 0,
  nativeMarkers: 0,
  workflows: 1,
  runtimeDepsMax: 12,
  lockfilePackagesMax: 700,
  sourceFilesMax: 150,
  prodLocMax: 10000,
  testFilesMax: 60,
  testLocRatioMax: 2.0,
})

const fakeDeps = (over: Partial<DoctorDeps> = {}): DoctorDeps => ({
  readBudget: () => GOOD_BUDGET,
  statMode: () => null,
  isPortFree: async () => true,
  keyPath: '/home/u/.flisk-code/key',
  port: 7777,
  ...over,
})

describe('checkBudget', () => {
  test('passes when every required cap is a number', () => {
    expect(checkBudget(GOOD_BUDGET)).toEqual({ name: 'budget', ok: true, detail: `${REQUIRED_CAPS.length} caps present` })
  })
  test('fails on invalid JSON', () => {
    expect(checkBudget('{').ok).toBe(false)
  })
  test('fails and names each missing cap', () => {
    const caps = JSON.parse(GOOD_BUDGET) as Record<string, unknown>
    delete caps.prodLocMax
    delete caps.testLocRatioMax
    const c = checkBudget(JSON.stringify(caps))
    expect(c.ok).toBe(false)
    expect(c.detail).toContain('prodLocMax')
    expect(c.detail).toContain('testLocRatioMax')
  })
  test('a string cap is not a cap', () => {
    const caps = JSON.parse(GOOD_BUDGET) as Record<string, unknown>
    caps.sourceFilesMax = '150'
    expect(checkBudget(JSON.stringify(caps)).detail).toContain('sourceFilesMax')
  })
  test('null, NaN-like and missing caps fail', () => {
    const caps = JSON.parse(GOOD_BUDGET) as Record<string, unknown>
    caps.runtimeDepsMax = null
    expect(checkBudget(JSON.stringify(caps)).ok).toBe(false)
  })
  test('a JSON array is not a budget object', () => {
    expect(checkBudget('[]').ok).toBe(false)
  })
  test('JSON null is a failed check, not a crash', () => {
    expect(checkBudget('null').ok).toBe(false)
    expect(checkBudget('null').detail).toContain('not an object')
  })
})

describe('checkPort', () => {
  test('port 0 needs no probe', async () => {
    let called = false
    const c = await checkPort(0, async () => {
      called = true
      return false
    })
    expect(c.ok).toBe(true)
    expect(called).toBe(false)
  })
  test('free port passes and the probe gets the port', async () => {
    let seen = -1
    const c = await checkPort(7777, async (p) => {
      seen = p
      return true
    })
    expect(seen).toBe(7777)
    expect(c).toEqual({ name: 'port', ok: true, detail: 'port 7777 is free on 127.0.0.1' })
  })
  test('busy port fails', async () => {
    const c = await checkPort(7777, async () => false)
    expect(c).toEqual({ name: 'port', ok: false, detail: 'port 7777 is in use on 127.0.0.1' })
  })
  test('a probe that throws is a failed check, not a crash', async () => {
    const c = await checkPort(7777, async () => {
      throw new Error('boom')
    })
    expect(c.ok).toBe(false)
    expect(c.detail).toContain('could not be checked')
  })
})

describe('checkKeyFile', () => {
  test('no key file is fine', () => {
    expect(checkKeyFile('/k', () => null)).toEqual({ name: 'key', ok: true, detail: 'no key file stored yet' })
  })
  test('mode 0600 passes', () => {
    expect(checkKeyFile('/k', () => 0o100600).ok).toBe(true)
  })
  test('group or world readable fails and shows the mode', () => {
    const c = checkKeyFile('/k', () => 0o100644)
    expect(c.ok).toBe(false)
    expect(c.detail).toBe('key file mode is 644; expected 600')
  })
  test('group write alone fails', () => {
    expect(checkKeyFile('/k', () => 0o100620).ok).toBe(false)
  })
  test('owner-only but more permissive owner bits still pass the group/world rule', () => {
    expect(checkKeyFile('/k', () => 0o100700).ok).toBe(true)
  })
  test('a stat error is a failed check, not a crash', () => {
    const c = checkKeyFile('/k', () => {
      throw new Error('EACCES')
    })
    expect(c).toEqual({ name: 'key', ok: false, detail: 'key file could not be inspected' })
  })
  test('stat is asked about the given key path', () => {
    let asked = ''
    checkKeyFile('/home/u/.flisk-code/key', (p) => {
      asked = p
      return null
    })
    expect(asked).toBe('/home/u/.flisk-code/key')
  })
})

describe('runDoctor', () => {
  test('all good gives three passing checks in order', async () => {
    const checks = await runDoctor(fakeDeps())
    expect(checks.map((c) => c.name)).toEqual(['budget', 'port', 'key'])
    expect(exitCodeFor(checks)).toBe(0)
  })
  test('a missing budget file fails only the budget check', async () => {
    const checks = await runDoctor(
      fakeDeps({
        readBudget: () => {
          throw new Error('ENOENT')
        },
      }),
    )
    expect(checks[0]).toEqual({ name: 'budget', ok: false, detail: 'budget/budget.json is missing or unreadable' })
    expect(checks[1]!.ok).toBe(true)
    expect(exitCodeFor(checks)).toBe(1)
  })
  test('a busy port and bad key mode both report', async () => {
    const checks = await runDoctor(fakeDeps({ isPortFree: async () => false, statMode: () => 0o100644 }))
    expect(checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(['port', 'key'])
    expect(exitCodeFor(checks)).toBe(1)
  })
  test('the key check reads the key path from deps', async () => {
    let asked = ''
    await runDoctor(
      fakeDeps({
        keyPath: '/custom/key',
        statMode: (p) => {
          asked = p
          return null
        },
      }),
    )
    expect(asked).toBe('/custom/key')
  })
  test('the port probe uses the port from deps', async () => {
    let asked = -1
    await runDoctor(
      fakeDeps({
        port: 9123,
        isPortFree: async (p) => {
          asked = p
          return true
        },
      }),
    )
    expect(asked).toBe(9123)
  })
})

describe('formatReport and exitCodeFor', () => {
  const pass: Check = { name: 'a', ok: true, detail: 'fine' }
  const fail: Check = { name: 'b', ok: false, detail: 'broke' }
  test('one line per check with ok or FAIL', () => {
    expect(formatReport([pass, fail])).toBe('ok   a: fine\nFAIL b: broke')
  })
  test('empty list exits 0', () => {
    expect(exitCodeFor([])).toBe(0)
  })
  test('any failure exits 1', () => {
    expect(exitCodeFor([pass, fail])).toBe(1)
  })
})

describe('parseDoctorArgs', () => {
  test('no args uses port 0', () => {
    expect(parseDoctorArgs([])).toEqual({ ok: true, port: 0 })
  })
  test('--port is accepted in both forms', () => {
    expect(parseDoctorArgs(['--port', '8080'])).toEqual({ ok: true, port: 8080 })
    expect(parseDoctorArgs(['--port=8081'])).toEqual({ ok: true, port: 8081 })
  })
  test('--open is rejected for doctor', () => {
    expect(parseDoctorArgs(['--open'])).toEqual({ ok: false, error: '--open is not a doctor option' })
  })
  test('bad port is rejected', () => {
    const r = parseDoctorArgs(['--port', '70000'])
    expect(r.ok).toBe(false)
  })
  test('stray words are rejected', () => {
    expect(parseDoctorArgs(['fix'])).toEqual({ ok: false, error: 'unexpected argument: fix' })
  })
})
