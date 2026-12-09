// Markup contract between index.html, the stylesheets and the JS renderers: ids, classes, icon symbols and CSP.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const read = (name: string) => readFileSync(join(dir, name), 'utf8')
const html = read('index.html')
const css = read('components.css') + read('styles.css')
const js = { app: read('app.js'), panels: read('panels.js'), dom: read('dom.js') }
const literals = (text: string) => [...text.matchAll(/'([^']*)'/g)].map((m) => m[1])

// Classes panels.js can emit: static strings after `class:`, icon() class args, and the list built in taskRow.
// Template-built names (kind-, tone-, state-, icon-button extras) are listed by hand because they vary at runtime.
const DYNAMIC = [
  'kind-js', 'kind-ts', 'kind-json', 'kind-md', 'kind-css', 'kind-html', 'kind-yml', 'kind-file',
  'tone-idle', 'tone-busy', 'tone-ok', 'tone-stopped',
  'state-idle', 'state-running', 'state-done', 'state-stopped',
  'icon-button', 'chip-round', 'active', 'task-item', 'done', 'todo', 'user', 'expired', 'refused', 'result', 'approval',
]
const emittedClasses = () => {
  const src = js.panels
  const tails = [...src.matchAll(/class(?:Name)?:\s*([^,}\n]+)/g)].map((m) => m[1])
  const iconArgs = [...src.matchAll(/,\s*'(icon[\w\s-]*)'/g)].map((m) => m[1])
  const tokens = [...tails, ...iconArgs].flatMap((t) =>
    t.replace(/=== '[^']*'/g, '').match(/'[^']*'/g)?.flatMap((s) => s.slice(1, -1).split(/\s+/)) ?? [],
  )
  return new Set([...tokens, ...DYNAMIC, 'icon'].filter((c) => /^[a-z][\w-]*$/.test(c)))
}
const hasRule = (cls: string) => new RegExp(`\\.${cls}(?![\\w-])`).test(css)

describe('markup contract', () => {
  test('every id used by app.js and panels.js exists exactly once in index.html', () => {
    const used = new Set<string>()
    for (const src of [js.app, js.panels]) {
      for (const m of src.matchAll(/\$\('([^']+)'\)/g)) used.add(m[1])
      for (const m of src.matchAll(/\bid: '([^']+)'/g)) used.add(m[1])
    }
    const bad = [...used].filter((id) => [...html.matchAll(new RegExp(`\\bid="${id}"`, 'g'))].length !== 1)
    expect(used.size).toBeGreaterThan(10)
    expect(bad).toEqual([])
  })

  test('every class panels.js emits has a CSS rule in components.css or styles.css', () => {
    const missing = [...emittedClasses()].filter((c) => !hasRule(c)).sort()
    expect(missing).toEqual([])
  })

  test('every <use href="#…"> in index.html and every icon the JS asks for has a matching <symbol>', () => {
    const symbols = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]))
    const hrefs = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<use href="#([^"]+)"/g)].map((m) => m[1])
    // Short names map to sprite ids as dom.js SPRITE_ALIAS does.
    const alias: Record<string, string> = { branch: 'git-branch', chevron: 'chevron-down', check: 'check-circle', dots: 'more', back: 'chevron-left', forward: 'chevron-right' }
    const jsIcons = [...js.panels.matchAll(/icon\('([a-z-]+)'/g)].map((m) => `i-${alias[m[1]] ?? m[1]}`)
    const missing = [...new Set([...hrefs, ...jsIcons])].filter((id) => !symbols.has(id))
    expect(hrefs.length).toBeGreaterThan(0)
    expect(missing).toEqual([])
  })

  test('index.html and JS sources carry no inline style or script (CSP)', () => {
    expect(html).not.toMatch(/\sstyle="/)
    expect(html).not.toMatch(/<style[\s>]/)
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
    expect(html).not.toMatch(/\son[a-z]+="/)
    for (const src of Object.values(js)) {
      expect(src).not.toMatch(/\bstyle\s*:/)
      expect(src).not.toMatch(/setAttribute\(\s*['"]style['"]/)
    }
  })
  test('Astryx pages use only hAlign values the Stack knows, and Usage says "not reported" for a wholly unreported account or period', () => {
    // hAlign="space-between" is not a value: it silently left the Scheduled and Usage headers unspread.
    const astryx = join(dir, '..', 'astryx')
    for (const f of ['Scheduled.tsx', 'Usage.tsx']) {
      const src = readFileSync(join(astryx, f), 'utf8')
      const used = [...src.matchAll(/hAlign="([^"]+)"/g)].map((m) => m[1])
      expect(used.length).toBeGreaterThan(0)
      expect(used.filter((v) => !['start', 'center', 'end', 'between', 'stretch'].includes(v))).toEqual([])
    }
    const usage = readFileSync(join(astryx, 'Usage.tsx'), 'utf8')
    expect(usage).toContain("acct.rows.every((r) => r.turns > 0 && r.unreported === r.turns)")
    expect(usage).toContain("t.unreported === t.turns ? 'Tokens not reported'")
  })
})

test('the native approval card leaves room under the last thread row', () => {
  const src = (f: string) => readFileSync(join(dir, '..', 'astryx', f), 'utf8')
  expect(src('App.tsx')).toContain('s20-approval-room')
  expect(src('shell.css')).toMatch(/\.s20-approval-room\s*\{[^}]*height:/)
})
