// flisk-code doctor: read-only local checks. Every host effect (file reads, stat, port probe) is injected,
// so tests run with fakes and no network. The real wiring is in realDoctorDeps().
import { createServer } from 'node:net'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from './args'

export interface Check {
  name: string
  ok: boolean
  detail: string
}

export interface DoctorDeps {
  /** Contents of budget/budget.json. Throws when the file is missing. */
  readBudget(): string
  /** st_mode of the file, or null when it does not exist. Throws on other errors. */
  statMode(path: string): number | null
  /** True when nothing listens on 127.0.0.1 at this port. */
  isPortFree(port: number): Promise<boolean>
  /** Paste-key file written by keystore.saveKey (the same path the server reads). */
  keyPath: string
  /** Launch port to probe. 0 means the OS picks a free one per launch, so there is nothing to probe. */
  port: number
}

/** Caps that the budget check (scripts/check-budget.mjs) reads. All must be present as numbers. */
export const REQUIRED_CAPS = [
  'packageJsonMax',
  'runtimeDepsMax',
  'sourceFilesMax',
  'prodLocMax',
  'testFilesMax',
  'testLocRatioMax',
] as const

export function checkBudget(text: string): Check {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { name: 'budget', ok: false, detail: 'budget/budget.json does not parse' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { name: 'budget', ok: false, detail: 'budget/budget.json is not an object' }
  }
  const caps = parsed as Record<string, unknown>
  const missing = REQUIRED_CAPS.filter((k) => typeof caps[k] !== 'number' || !Number.isFinite(caps[k]))
  if (missing.length > 0) {
    return { name: 'budget', ok: false, detail: `missing or non-numeric caps: ${missing.join(', ')}` }
  }
  return { name: 'budget', ok: true, detail: `${REQUIRED_CAPS.length} caps present` }
}

export async function checkPort(port: number, isPortFree: DoctorDeps['isPortFree']): Promise<Check> {
  if (port === 0) return { name: 'port', ok: true, detail: 'port 0: a free port is picked per launch' }
  try {
    const free = await isPortFree(port)
    return free
      ? { name: 'port', ok: true, detail: `port ${port} is free on 127.0.0.1` }
      : { name: 'port', ok: false, detail: `port ${port} is in use on 127.0.0.1` }
  } catch {
    return { name: 'port', ok: false, detail: `port ${port} could not be checked` }
  }
}

export function checkKeyFile(keyPath: string, statMode: DoctorDeps['statMode']): Check {
  let mode: number | null
  try {
    mode = statMode(keyPath)
  } catch {
    return { name: 'key', ok: false, detail: 'key file could not be inspected' }
  }
  if (mode === null) return { name: 'key', ok: true, detail: 'no key file stored yet' }
  const perms = mode & 0o777
  if ((perms & 0o077) !== 0) {
    return { name: 'key', ok: false, detail: `key file mode is ${perms.toString(8)}; expected 600` }
  }
  return { name: 'key', ok: true, detail: 'key file mode is 600' }
}

/** Runs all three checks. Never throws; an unreadable budget file is a failed check. */
export async function runDoctor(deps: DoctorDeps): Promise<Check[]> {
  let budget: Check
  try {
    budget = checkBudget(deps.readBudget())
  } catch {
    budget = { name: 'budget', ok: false, detail: 'budget/budget.json is missing or unreadable' }
  }
  const port = await checkPort(deps.port, deps.isPortFree)
  const key = checkKeyFile(deps.keyPath, deps.statMode)
  return [budget, port, key]
}

export function formatReport(checks: readonly Check[]): string {
  return checks.map((c) => `${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${c.detail}`).join('\n')
}

export function exitCodeFor(checks: readonly Check[]): number {
  return checks.every((c) => c.ok) ? 0 : 1
}

/** Parses doctor argv. Only --port and --help are doctor options; --open is rejected. */
export function parseDoctorArgs(argv: readonly string[]): { ok: true; port: number } | { ok: false; error: string } {
  const r = parseArgs(argv)
  if (!r.ok) return r
  if (r.args.open) return { ok: false, error: '--open is not a doctor option' }
  return { ok: true, port: r.args.port }
}

const ROOT = resolve(import.meta.dir, '..')

/** Real probe: binds and releases 127.0.0.1:port. Only used by the CLI, never by tests. */
export function realPortFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const srv = createServer()
    srv.once('error', () => done(false))
    srv.listen(port, '127.0.0.1', () => srv.close(() => done(true)))
  })
}

export function realDoctorDeps(port: number): DoctorDeps {
  return {
    readBudget: () => readFileSync(join(ROOT, 'budget', 'budget.json'), 'utf8'),
    statMode: (p) => {
      try {
        return statSync(p).mode
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      }
    },
    isPortFree: realPortFree,
    // Same default as app/server/index.ts start().
    keyPath: join(homedir(), '.flisk-code', 'key'),
    port,
  }
}
