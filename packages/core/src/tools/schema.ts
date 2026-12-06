// Schema builder. The model is offered every registered tool; each W call still gets a card from the gate.
import type { ToolSpec } from '../provider'
import { REGISTRY, type ToolEntry } from './catalog'

export function schemasFor(registry: ReadonlyMap<string, ToolEntry> = REGISTRY): ToolSpec[] {
  return [...registry.values()].map(({ name, description, parameters }) => ({ name, description, parameters }))
}
