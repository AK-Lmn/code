import { describe, expect, test } from 'bun:test'
import { parseArgs, USAGE } from './args'

const ok = (argv: string[]) => {
  const r = parseArgs(argv)
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`)
  return r.args
}
const fail = (argv: string[]) => {
  const r = parseArgs(argv)
  if (r.ok) throw new Error('expected an error')
  return r.error
}

describe('parseArgs defaults', () => {
  test('empty argv gives port 0, no open, no help', () => {
    expect(ok([])).toEqual({ port: 0, open: false, help: false })
  })
})

describe('parseArgs --port', () => {
  test('space form', () => expect(ok(['--port', '7777']).port).toBe(7777))
  test('equals form', () => expect(ok(['--port=8080']).port).toBe(8080))
  test('0 means OS-chosen per-launch port', () => expect(ok(['--port', '0']).port).toBe(0))
  test('65535 is the upper bound', () => expect(ok(['--port=65535']).port).toBe(65535))
  test('last --port wins', () => expect(ok(['--port', '1', '--port', '2']).port).toBe(2))
  test('rejects 65536', () => expect(fail(['--port', '65536'])).toContain('invalid port'))
  test('rejects negative', () => expect(fail(['--port=-1'])).toContain('invalid port'))
  test('rejects non-numeric', () => expect(fail(['--port', 'abc'])).toContain('invalid port'))
  test('rejects decimals and exponent forms', () => {
    expect(fail(['--port', '80.5'])).toContain('invalid port')
    expect(fail(['--port', '1e3'])).toContain('invalid port')
  })
  test('rejects leading zeros and whitespace', () => {
    expect(fail(['--port', '0080'])).toContain('invalid port')
    expect(fail(['--port', ' 80'])).toContain('invalid port')
  })
  test('rejects six digits', () => expect(fail(['--port', '100000'])).toContain('invalid port'))
  test('missing value at end is an error', () => expect(fail(['--port'])).toBe('--port needs a value'))
  test('empty equals value is an error', () => expect(fail(['--port='])).toBe('--port needs a value'))
  test('next token that is a flag is not a value', () => {
    expect(fail(['--port', '--open'])).toBe('--port needs a value')
  })
})

describe('parseArgs --open and --help', () => {
  test('--open turns browser opening on', () => expect(ok(['--open']).open).toBe(true))
  test('browser is not opened without the flag', () => expect(ok(['--port', '0']).open).toBe(false))
  test('--help sets help', () => expect(ok(['--help']).help).toBe(true))
  test('-h is an alias for --help', () => expect(ok(['-h']).help).toBe(true))
  test('flags combine in any order', () => {
    expect(ok(['--open', '--port=9000', '-h'])).toEqual({ port: 9000, open: true, help: true })
  })
})

describe('parseArgs rejects unknown input', () => {
  test('unknown flag', () => expect(fail(['--verbose'])).toBe('unexpected argument: --verbose'))
  test('stray positional word', () => expect(fail(['serve'])).toBe('unexpected argument: serve'))
  test('a token in argv is rejected, not silently accepted', () => {
    expect(fail(['--token', 'abc'])).toBe('unexpected argument: --token')
  })
  test('--port=0 style with extra text is not a number', () => {
    expect(fail(['--port=0x10'])).toContain('invalid port')
  })
})

describe('USAGE', () => {
  test('documents every supported flag', () => {
    for (const flag of ['--port', '--open', '--help']) expect(USAGE).toContain(flag)
  })
})
