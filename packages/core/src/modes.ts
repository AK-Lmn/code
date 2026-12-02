// Per-mode tool exposure (ADR-104) and the task taint model (ADR-115, rules T1-T5).
// Pure: no IO. The gate (gate.ts) still makes the auto/card/deny call; this file
// supplies the schema list a mode may send and the taint input the gate reads.
import { gate, type Decision, type Mode, type ToolClass } from './gate'
import type { ToolSpec } from './provider'

export interface ToolDef extends ToolSpec { cls: ToolClass }

// Shorthand for a flat string-argument JSON schema.
const P = (...keys: string[]) => ({
  type: 'object',
  properties: Object.fromEntries(keys.map((k) => [k, { type: 'string' }])),
  required: keys,
})

// Class R is read-only (auto in every mode). Everything else is W; run_command is 'shell'.
export const TOOLS: readonly ToolDef[] = [
  { name: 'read_file', cls: 'read', description: 'Read a file under the project root.', parameters: P('path') },
  { name: 'list_dir', cls: 'read', description: 'List a directory under the project root.', parameters: P('path') },
  { name: 'search', cls: 'read', description: 'Search project files for a text pattern.', parameters: P('pattern') },
  { name: 'git_read', cls: 'read', description: 'Read-only git query (status, diff, log, show).', parameters: P('args') },
  { name: 'write_file', cls: 'write', description: 'Write a whole file under the project root.', parameters: P('path', 'content') },
  { name: 'edit_file', cls: 'write', description: 'Replace text in a file under the project root.', parameters: P('path', 'old', 'new') },
  { name: 'run_command', cls: 'shell', description: 'Run an argv command in the project root.', parameters: P('argv') },
  { name: 'git_write', cls: 'write', description: 'Git write (commit, branch, checkout).', parameters: P('args') },
  { name: 'web_fetch', cls: 'write', description: 'Fetch a URL.', parameters: P('url') },
]

// Plan sends only class R schemas; Ask sends every tool (each W call still gets a card).
export function schemasFor(mode: Mode, tools: readonly ToolDef[] = TOOLS): ToolSpec[] {
  const visible = mode === 'plan' ? tools.filter((t) => t.cls === 'read') : tools
  return visible.map(({ name, description, parameters }) => ({ name, description, parameters }))
}

// Hard-refused at the write boundary (write_file and edit_file) in every mode: .git/** (hooks, config) and
// root .github/** (CI workflows). Input is a project-relative path. Case-insensitive, like the default APFS volume.
export function isProtectedPath(rel: string): boolean {
  const parts = rel.replace(/\\/g, '/').split('/').filter(Boolean).map((s) => s.toLowerCase())
  return parts.includes('.git') || parts[0] === '.github'
}

// Execution-sensitive paths: protected paths plus build and dependency config. These are not refused
// outright. Nothing auto-writes them yet, and canAutoWrite refuses them. Input is a project-relative path.
const SENSITIVE_BASENAMES = new Set([
  'Makefile', 'package.json', 'package-lock.json', 'bun.lock', 'bun.lockb', 'yarn.lock',
  'pnpm-lock.yaml', '.npmrc', '.envrc', '.gitattributes',
])

export function isExecSensitive(rel: string): boolean {
  const parts = rel.replace(/\\/g, '/').split('/').filter(Boolean)
  const base = parts[parts.length - 1] ?? ''
  return isProtectedPath(rel) || SENSITIVE_BASENAMES.has(base)
}

// T1-T5: taint is task-scoped and sticky. Only a UI action clears it.
export interface TaintState { readonly tainted: boolean }
export const CLEAN: TaintState = { tainted: false }

// Results that carry no outside content. Any other tool's result taints, including unknown tools (fail closed).
const CLEAN_RESULT_TOOLS = new Set(['write_file', 'edit_file'])

export function afterResult(s: TaintState, tool: string, opts: { outsideRoot?: boolean } = {}): TaintState {
  if (s.tainted) return s
  const taints = opts.outsideRoot === true || !CLEAN_RESULT_TOOLS.has(tool)
  return taints ? { tainted: true } : s
}

// T2: only a UI action clears taint. A model-initiated clear is a no-op.
export function clearTaint(s: TaintState, by: 'ui' | 'model'): TaintState {
  return by === 'ui' ? CLEAN : s
}

// Tainted non-read calls never run automatically. Reads do not mutate, so they stay auto.
export function finalDecision(d: Decision, cls: ToolClass, s: TaintState): Decision {
  return s.tainted && cls !== 'read' && d === 'auto' ? 'card' : d
}

// Full decision for one emitted call. Unknown tool names are denied before any gate lookup.
export function decideCall(tool: string, mode: Mode, s: TaintState, tools: readonly ToolDef[] = TOOLS): Decision {
  const def = tools.find((t) => t.name === tool)
  if (!def) return 'deny'
  return finalDecision(gate(def.cls, mode, s.tainted), def.cls, s)
}

// T3: auto write only in Autonomous, clean taint, inside the root, not denied, not execution-sensitive.
// Not wired in MVP (Plan and Ask only; ADR-115 recommendation).
export function canAutoWrite(i: { autonomous: boolean; taint: TaintState; rel: string; inRoot: boolean; denied: boolean }): boolean {
  return i.autonomous && !i.taint.tainted && i.inRoot && !i.denied && !isExecSensitive(i.rel)
}
