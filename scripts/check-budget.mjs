// Counts T3-style bloat markers. Exits 1 on breach. Run: node scripts/check-budget.mjs
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const b = JSON.parse(readFileSync('budget/budget.json', 'utf8'))
const files = execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8' }).split('\n').filter(Boolean)
const count = (re) => files.filter((f) => re.test(f)).length
const pkgs = files.filter((f) => /(^|\/)package\.json$/.test(f))
const deps = pkgs.reduce((n, f) => n + Object.keys(JSON.parse(readFileSync(f, 'utf8')).dependencies ?? {}).length, 0)
const rows = {
  packageJson: [pkgs.length, b.packageJsonMax],
  patches: [count(/(^|\/)patches\/|\.patch$/), b.patches],
  nativeMarkers: [count(/\.node$|binding\.gyp$|Cargo\.toml$|\.rs$|\.swift$|\.kt$/), b.nativeMarkers],
  workflows: [count(/^\.github\/workflows\/.+\.ya?ml$/), b.workflows],
  runtimeDeps: [deps, b.runtimeDepsMax],
  sourceFiles: [count(/^(packages|app)\/.*\.(ts|tsx|js|mjs)$/) - count(/\.test\.(ts|tsx)$/), b.sourceFilesMax],
}
let bad = false
for (const [k, [v, max]] of Object.entries(rows)) {
  const fail = v > max
  bad ||= fail
  console.log(`${fail ? 'FAIL' : 'ok  '} ${k}: ${v} / ${max}`)
}
process.exit(bad ? 1 : 0)
