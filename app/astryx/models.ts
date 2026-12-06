// What the model picker lists, built from /api/status, /api/catalog and OpenCode Go's model list. No React here, so the
// grouping, the company behind each model and the search are tested on their own.

export const LOCAL = 'On this computer'
export const FREE = 'Free with Flisk'
export const KEYED = 'Needs your API key'

// Company id -> the words a person may search it by. The first is the name shown.
const COMPANIES: Record<string, string[]> = {
  flisk: ['Flisk'],
  anthropic: ['Anthropic', 'Claude'],
  openai: ['OpenAI', 'ChatGPT'],
  amazon: ['Amazon', 'AWS', 'Bedrock'],
  opencode: ['OpenCode', 'Zen'],
  openrouter: ['OpenRouter'],
  deepseek: ['DeepSeek'],
  qwen: ['Qwen', 'Alibaba'],
  moonshot: ['Moonshot', 'Kimi'],
  zai: ['Z.ai', 'Zhipu', 'GLM'],
  minimax: ['MiniMax'],
  google: ['Google', 'Gemini', 'Gemma'],
  mistral: ['Mistral'],
  meta: ['Meta', 'Llama'],
  xai: ['xAI', 'Grok'],
}

// The maker of a model, read from its id. A reseller (OpenCode, Bedrock) lists other companies' models.
const MAKERS: Array<[RegExp, string]> = [
  [/^claude/, 'anthropic'], [/^(gpt|o\d)/, 'openai'], [/^deepseek/, 'deepseek'], [/^qwen/, 'qwen'], [/^(kimi|moonshot)/, 'moonshot'],
  [/^glm/, 'zai'], [/^minimax/, 'minimax'], [/^(gemini|gemma)/, 'google'], [/^(mistral|devstral|codestral)/, 'mistral'], [/^llama/, 'meta'],
  [/^grok/, 'xai'], [/^amazon\./, 'amazon'], [/^flisk/, 'flisk'],
]
const PROVIDER_MARK: Record<string, string> = { bedrock: 'amazon', 'opencode-go': 'opencode' }

export function companyOf(model: string, provider: string): string {
  const id = (model.split('/').pop() ?? '').toLowerCase()
  return MAKERS.find(([re]) => re.test(id))?.[1] ?? PROVIDER_MARK[provider] ?? provider
}

export const companyName = (id: string) => COMPANIES[id]?.[0] ?? id

export interface Row {
  id: string
  label: string
  /** Logo id of the model's maker. */
  company: string
  group: string
  /** Who serves it, for the provider rail. */
  provider: string
  providerName: string
  kind: 'local' | 'use' | 'key' | 'settings'
  /** Short text at the end of the row: the price tier, or what is missing. */
  meta?: string
  model?: string
  search: string
}

export interface Provider { id: string; label: string; agent?: boolean; hasKey?: boolean; models?: string[]; note?: string; baseUrl?: string }
export interface CatalogModel { id: string; name: string; provider: string; providerName: string; price: string; free: boolean; model: string }

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function buildRows(providers: Provider[], catalog: CatalogModel[], ocModels: string[]): Row[] {
  const rows: Row[] = []
  const add = (r: Omit<Row, 'search'>) => {
    const words = [r.label, r.model ?? '', r.providerName, r.group, r.kind === 'local' ? 'login local' : '', ...(COMPANIES[r.company] ?? [r.company]), ...(COMPANIES[PROVIDER_MARK[r.provider] ?? r.provider] ?? [])]
    rows.push({ ...r, search: words.join(' ').toLowerCase() })
  }
  // `agent` marks a program on this computer, with its own sign-in. Its models come from the connector file.
  for (const p of providers.filter((x) => x.agent)) {
    const short = p.label.replace(/ \(.*\)$/, '')
    for (const m of p.models ?? []) {
      add({ id: `${p.id}/${m}`, label: `${short} ${capital(m)}`, company: companyOf(short.toLowerCase(), p.id), group: LOCAL, provider: p.id, providerName: 'This computer', kind: 'local', model: m, meta: p.hasKey === false ? 'not installed' : undefined })
    }
  }
  for (const m of catalog.filter((x) => x.free)) {
    add({ id: `flisk/${m.model}`, label: m.name, company: companyOf(m.model, 'flisk'), group: FREE, provider: 'flisk', providerName: 'Flisk', kind: 'use', model: m.model })
  }
  const oc = providers.find((p) => p.id === 'opencode-go')
  if (oc?.hasKey) {
    for (const m of ocModels) {
      add({ id: `opencode-go/${m}`, label: m, company: companyOf(m, 'opencode-go'), group: 'OpenCode Go', provider: 'opencode-go', providerName: 'OpenCode Go', kind: 'use', model: m })
    }
  }
  for (const m of catalog.filter((x) => !x.free)) {
    // A catalog entry with no model stands for "whatever else this provider has".
    const label = m.model ? m.name.replace(/ \([^)]*\)$/, '') : `More ${m.providerName} models`
    add({ id: `key/${m.provider}/${m.id}`, label, company: companyOf(m.model, m.provider), group: KEYED, provider: m.provider, providerName: m.providerName, kind: 'key', meta: m.model ? m.price : undefined })
  }
  if (oc && !oc.hasKey) {
    add({ id: 'add/opencode-go', label: 'OpenCode Go', company: 'opencode', group: KEYED, provider: 'opencode-go', providerName: 'OpenCode Go', kind: 'settings', meta: 'add in Settings' })
  }
  return rows
}

/** Every word of the query must appear in the row's name, model id, company or group. */
export function searchRows(rows: Row[], query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((r) => words.every((w) => r.search.includes(w)))
}
