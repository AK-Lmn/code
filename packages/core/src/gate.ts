// Pure permission gate: no IO. Plan mode can never auto-run or card a write.
// The loop resolves the path and looks up the deny list before calling gateCall (ADR-103).
export type Mode = 'plan' | 'ask'
export type ToolClass = 'read' | 'write' | 'shell'
export type Decision = 'auto' | 'card' | 'deny'

export interface ToolCall {
  name: string
  class: ToolClass
  resolvedPath?: string
}

const CLASSES: readonly string[] = ['read', 'write', 'shell']

export function gate(toolClass: ToolClass, mode: Mode, _tainted = false): Decision {
  if (toolClass === 'read') return 'auto'
  if (mode === 'plan') return 'deny'
  return 'card' // ask mode: every write/shell needs an approval card, taint or not
}

// Full decision for one call. denyResult is true when the loop's deny list matched
// the resolved path (secret paths, app data, .git writes). Unknown classes are denied.
// gate() never returns 'auto' for a non-read class, so a tainted write is never auto.
export function gateCall(call: ToolCall, mode: Mode, taint: boolean, denyResult = false): Decision {
  if (!CLASSES.includes(call.class)) return 'deny'
  if (denyResult) return 'deny'
  return gate(call.class, mode, taint)
}
