// Plan-mode schema builder (ADR-104). Plan sends only class R tool schemas.
// Ask sends every tool; each W call still gets a card from the gate.
import type { Mode } from '../gate'
import type { ToolSpec } from '../provider'
import { REGISTRY, type ToolEntry } from './registry'

export function schemasFor(mode: Mode, registry: ReadonlyMap<string, ToolEntry> = REGISTRY): ToolSpec[] {
  const entries = [...registry.values()]
  const visible = mode === 'plan' ? entries.filter((e) => e.cls === 'read') : entries
  return visible.map(({ name, description, parameters }) => ({ name, description, parameters }))
}
