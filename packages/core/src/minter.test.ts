// ADR-105 static boundary: approvals are minted only by app/server/approval.ts, and packages/core never imports app/.
// Plain fs + regex scanner, no dependencies. The negative fixture proves the scanner catches violations.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const REPO = resolve(dirname(SELF), '..', '..', '..')
const MINT_OWNER = join('app', 'server', 'approval.ts')
const MINT_RE = /\bmint\b|\bstartApprovalServer\b/
// Matches `from 'x'`, `import 'x'`, `import('x')` and `require('x')`.
const IMPORT_RE = /\b(?:from|import|require)\s*\(?\s*['"]([^'"\n]+)['"]/g
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git'])
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/

interface Violation { file: string; detail: string }

function sourceFiles(root: string, dir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(join(d, e.name))
      } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(e.name)) {
        out.push(join(d, e.name))
      }
    }
  }
  if (existsSync(join(root, dir))) walk(join(root, dir))
  return out
}

const isUnder = (p: string, dir: string) => p === dir || p.startsWith(dir + sep)

/** Non-test source under packages/ and app/ that mentions the minter, other than the owner. */
function findMintLeaks(root: string): Violation[] {
  const files = [...sourceFiles(root, 'packages'), ...sourceFiles(root, 'app')]
  return files
    .filter((f) => f !== SELF && !TEST_FILE.test(f) && relative(root, f) !== MINT_OWNER)
    .filter((f) => MINT_RE.test(readFileSync(f, 'utf8')))
    .map((file) => ({ file, detail: 'references the approval minter' }))
}

/** Any file under packages/ whose import resolves into app/. */
function findAppImports(root: string): Violation[] {
  const appDir = join(root, 'app')
  const out: Violation[] = []
  for (const file of sourceFiles(root, 'packages')) {
    if (file === SELF) continue
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
      const spec = m[1]!
      const hit = spec.startsWith('.')
        ? isUnder(resolve(dirname(file), spec), appDir)
        : /(^|\/)app(\/|$)/.test(spec)
      if (hit) out.push({ file, detail: `imports ${spec}` })
    }
  }
  return out
}

const files = (vs: Violation[], root: string) => vs.map((v) => relative(root, v.file)).sort()

test('only app/server/approval.ts references the approval minter', () => {
  const scanned = [...sourceFiles(REPO, 'packages'), ...sourceFiles(REPO, 'app')]
  // Guard against a scanner that silently walks nothing.
  expect(scanned.map((f) => relative(REPO, f))).toContain(MINT_OWNER)
  expect(findMintLeaks(REPO).map((v) => relative(REPO, v.file))).toEqual([])
})

test('packages/core never imports from app/', () => {
  expect(sourceFiles(REPO, join('packages', 'core')).length).toBeGreaterThan(0)
  expect(findAppImports(REPO).map((v) => relative(REPO, v.file))).toEqual([])
})

describe('negative fixture', () => {
  let base: string

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'minter-fixture-'))
    const write = (rel: string, body: string) => {
      const p = join(base, rel)
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, body)
    }
    // The owner may mint: must not be reported.
    write(MINT_OWNER, 'export function mint(p: unknown) { return p }\n')
    // A clean core module: must not be reported.
    write(join('packages', 'core', 'src', 'clean.ts'), "import { x } from './paths'\nexport const y = x\n")
    // Violations: a static import of app/ plus a mint call, and a dynamic import of app/.
    write(
      join('packages', 'core', 'src', 'loop.ts'),
      "import { mint } from '../../../app/server/approval'\nexport const run = () => mint({})\n",
    )
    write(
      join('packages', 'core', 'src', 'tools', 'tool.ts'),
      "export const load = () => import('../../../../app/server/guard')\n",
    )
  })

  afterAll(() => {
    rmSync(base, { recursive: true, force: true })
  })

  test('negative fixture: scanner catches a core import of app/ and a minter use outside the owner', () => {
    expect(files(findAppImports(base), base)).toEqual([
      join('packages', 'core', 'src', 'loop.ts'),
      join('packages', 'core', 'src', 'tools', 'tool.ts'),
    ])
    expect(files(findMintLeaks(base), base)).toEqual([join('packages', 'core', 'src', 'loop.ts')])
  })
})
