// Backend and model disclosure state (ADR-120). Pure: no IO, no DOM. Given the model id, the backend header
// value from /v1/messages and the first-run acknowledgement, returns the disclosure lines and the flags the UI needs.
// The client assumes no fallback (ADR-120 decision 1). OpenRouter is named only when the backend answered from
// OpenRouter, or when the caller says fallback is still possible (an operator fact the client cannot read itself).
// The page renders these strings with textContent. app/web/backend-badge.js mirrors the labels below.

export const BACKENDS = ['workers-ai', 'openrouter'] as const
export type Backend = (typeof BACKENDS)[number]
// 'missing': the header was absent or empty. 'unknown': a value this client does not recognise.
export type BackendState = Backend | 'missing' | 'unknown'
export type DisclosureTone = 'ok' | 'warn'

// Keep in step with app/web/backend-badge.js. The parity test in backend-badge.test.ts reads these values.
export const BACKEND_LABELS: Readonly<Record<Backend, string>> = Object.freeze({
  'workers-ai': 'Workers AI',
  openrouter: 'OpenRouter',
})
export const NOT_VERIFIED_LABEL = 'Backend not verified'

export const GATEWAY_LINE =
  'Prompts, file excerpts and tool results are sent to the Flisk inference gateway.'
export const FALLBACK_LINE =
  'If Workers AI cannot answer, the request may fall back to OpenRouter, a third-party router that also receives this content.'

export interface LastSeen {
  readonly model: string
  readonly backend: string
}

export interface DisclosureInput {
  readonly model: string
  readonly backendHeader?: string | null
  readonly acknowledged: boolean
  // What the page showed or recorded last time. Absent on the first run.
  readonly lastSeen?: LastSeen | null
  // Set by operator configuration when the gateway may still fall back to OpenRouter. Defaults to false.
  readonly fallbackPossible?: boolean
}

export interface Disclosure {
  readonly model: string
  readonly backend: BackendState
  // True only when the gateway reported a backend this client knows.
  readonly verified: boolean
  readonly namesOpenRouter: boolean
  readonly needsAcknowledgement: boolean
  // True when the model or the backend differs from lastSeen. The UI shows the disclosure again.
  readonly showAgain: boolean
  readonly tone: DisclosureTone
  readonly lines: readonly string[]
}

export function normalizeModel(model: unknown): string {
  return typeof model === 'string' ? model.trim() : ''
}

export function normalizeBackend(header: unknown): BackendState {
  if (typeof header !== 'string' || header.trim() === '') return 'missing'
  const value = header.trim().toLowerCase()
  return (BACKENDS as readonly string[]).includes(value) ? (value as Backend) : 'unknown'
}

function servedLine(model: string, backend: BackendState): string {
  const name = model === '' ? 'This model' : `Model ${model}`
  if (backend === 'workers-ai') return `${name} was served by Workers AI.`
  if (backend === 'openrouter') return `${name} was served by OpenRouter, a third-party router.`
  if (backend === 'unknown') {
    return `${name}: the gateway reported a backend this client does not recognise. Backend not verified.`
  }
  return `${name}: Workers AI is the expected backend, but it is not verified. The gateway did not report which backend answered.`
}

export function buildDisclosure(input: DisclosureInput): Disclosure {
  const model = normalizeModel(input.model)
  const backend = normalizeBackend(input.backendHeader)
  const verified = backend === 'workers-ai' || backend === 'openrouter'
  const namesOpenRouter = backend === 'openrouter' || input.fallbackPossible === true
  const lastSeen = input.lastSeen ?? null
  const showAgain =
    lastSeen !== null &&
    (normalizeModel(lastSeen.model) !== model || normalizeBackend(lastSeen.backend) !== backend)
  const lines = [GATEWAY_LINE, servedLine(model, backend)]
  if (namesOpenRouter && backend !== 'openrouter') lines.push(FALLBACK_LINE)
  return {
    model,
    backend,
    verified,
    namesOpenRouter,
    needsAcknowledgement: input.acknowledged !== true,
    showAgain,
    tone: backend === 'workers-ai' ? 'ok' : 'warn',
    lines,
  }
}
