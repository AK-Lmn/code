// Pure permission gate: no IO. A write or shell call is never 'auto' here: it always reaches the approval step.
// The loop resolves the path and looks up the deny list before calling gateCall (ADR-103).
// Who answers the approval step (ADR-126): the person ('ask', "Co-pilot") or Flisk Code itself ('autopilot').
// The gate and every refusal are the same in both, so the mode is not one of their inputs.
export type Mode = 'ask' | 'autopilot'
export type ToolClass = 'read' | 'write' | 'shell'
export type Decision = 'auto' | 'card' | 'deny'

export interface ToolCall {
  name: string
  class: ToolClass
  resolvedPath?: string
}

const CLASSES: readonly string[] = ['read', 'write', 'shell']

export function gate(toolClass: ToolClass, _tainted = false): Decision {
  return toolClass === 'read' ? 'auto' : 'card' // every write/shell reaches the approval step, taint or not
}

// Full decision for one call. denyResult is true when the loop's deny list matched
// the resolved path (secret paths, app data, .git writes). Unknown classes are denied.
// gate() never returns 'auto' for a non-read class, so a tainted write is never auto.
export function gateCall(call: ToolCall, taint: boolean, denyResult = false): Decision {
  if (!CLASSES.includes(call.class)) return 'deny'
  if (denyResult) return 'deny'
  return gate(call.class, taint)
}
