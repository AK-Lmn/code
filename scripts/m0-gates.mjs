// M0 exit gates runner (plan v0.4 section 4). Reports G1..G5 as PASS, FAIL or BLOCKED.
// Run: node scripts/m0-gates.mjs   Exit 1 only when a gate is FAIL. BLOCKED never fails the run.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const HOSTILE = 'app/server/hostile.test.ts'
const SENTINEL = 'app/server/sentinel.test.ts'

// Owner decisions from plan section 13. Each one is BLOCKED until the owner records it.
export const OWNER_DECISIONS = [
  'staffing (two engineers)',
  'repo visibility and distribution (ADR-110)',
  'autonomous auto writes (ADR-115)',
  'residual acceptances (ADR-105, 106, 117, 119)',
  'hosted vs BYO billing and neuron pool unit',
  'fallback model name if G1 fails',
  'CODEOWNERS members and budget-increase rights',
  'release signing identity and workflow (M4)',
  'flisk-inference operator settings and PR1-PR6',
  'UI sizing at M0 exit',
  'G1 thresholds (values)',
  'test costing and dogfood test budget',
]

// Pure decision. results: { tests, hostile, sentinel, budget } each { ok, detail }, plus inferenceKey boolean.
export function decideGates({ tests, hostile, sentinel, budget, inferenceKey }) {
  const verdict = (r) => (r.ok ? 'PASS' : 'FAIL')
  return [
    { id: 'T', title: 'bun test', status: verdict(tests), detail: tests.detail },
    inferenceKey
      ? { id: 'G1', title: 'inference spike', status: 'FAIL', detail: 'FLISK_INFERENCE_KEY is set, but the spike runner is not wired into this script' }
      : { id: 'G1', title: 'inference spike', status: 'BLOCKED', detail: 'FLISK_INFERENCE_KEY not set' },
    { id: 'G2', title: 'hostile-origin suite', status: verdict(hostile), detail: hostile.detail },
    { id: 'G3', title: 'sentinel (key never leaks)', status: verdict(sentinel), detail: sentinel.detail },
    { id: 'G4', title: 'budget', status: verdict(budget), detail: budget.detail },
    { id: 'G5', title: 'owner decisions', status: 'BLOCKED', detail: `${OWNER_DECISIONS.length} open: ${OWNER_DECISIONS.join('; ')}` },
  ]
}

export function formatReport(rows) {
  const lines = rows.map((r) => `${r.status.padEnd(8)}${r.id} ${r.title}: ${r.detail}`)
  const count = (s) => rows.filter((r) => r.status === s).length
  lines.push(`M0 gates: ${count('PASS')} PASS, ${count('FAIL')} FAIL, ${count('BLOCKED')} BLOCKED`)
  return lines.join('\n')
}

export function exitCode(rows) {
  return rows.some((r) => r.status === 'FAIL') ? 1 : 0
}

const runCmd = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (r.error) return { ok: false, detail: `cannot run ${cmd}: ${r.error.message}` }
  return { ok: r.status === 0, detail: `exit ${r.status}` }
}

const runFile = (file) => {
  if (!existsSync(`${ROOT}${file}`)) return { ok: false, detail: `${file} missing` }
  const r = runCmd('bun', ['test', file])
  return { ok: r.ok, detail: `${file} ${r.ok ? 'passes' : 'fails'} (${r.detail})` }
}

function main() {
  const tests = runCmd('bun', ['test'])
  const hostile = runFile(HOSTILE)
  const sentinel = runFile(SENTINEL)
  const budget = runCmd(process.execPath, ['scripts/check-budget.mjs'])
  const rows = decideGates({
    tests: { ...tests, detail: `bun test ${tests.ok ? 'passes' : 'fails'} (${tests.detail})` },
    hostile,
    sentinel,
    budget: { ...budget, detail: `check-budget ${budget.ok ? 'green' : 'red'} (${budget.detail})` },
    inferenceKey: Boolean(process.env.FLISK_INFERENCE_KEY),
  })
  console.log(formatReport(rows))
  return exitCode(rows)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main()
}
