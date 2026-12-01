// Pure permission gate: no IO. Plan mode can never auto-run or card a write.
export type Mode = 'plan' | 'ask'
export type ToolClass = 'read' | 'write' | 'shell'
export type Decision = 'auto' | 'card' | 'deny'

export function gate(toolClass: ToolClass, mode: Mode, tainted = false): Decision {
  if (toolClass === 'read') return 'auto'
  if (mode === 'plan') return 'deny'
  return 'card' // ask mode: every write/shell needs an approval card, taint or not
  void tainted
}
