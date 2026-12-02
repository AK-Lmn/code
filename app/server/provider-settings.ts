// Provider settings (base URL and model) saved next to the key. Not secret, so no 0600 requirement, but written atomically.
// The key never goes in this file: it stays in the 0600 key file (ADR-106).
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { checkBaseUrl } from '../../bin/args'

export interface ProviderSettings {
  baseUrl: string
  model: string
}

const MODEL_PATTERN = /^[\w./:-]{1,120}$/

export function validateSettings(input: { baseUrl?: unknown; model?: unknown }, current: ProviderSettings): { ok: true; value: ProviderSettings } | { ok: false; error: string } {
  const baseUrl = input.baseUrl === undefined ? current.baseUrl : String(input.baseUrl).trim()
  const model = input.model === undefined ? current.model : String(input.model).trim()
  const url = checkBaseUrl(baseUrl)
  if (!url.ok) return { ok: false, error: url.error }
  if (!MODEL_PATTERN.test(model)) return { ok: false, error: 'invalid model id' }
  return { ok: true, value: { baseUrl: url.value, model } }
}

export function loadSettings(path: string, fallback: ProviderSettings): ProviderSettings {
  if (!existsSync(path)) return fallback
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Partial<ProviderSettings>
    const checked = validateSettings(v, fallback)
    return checked.ok ? checked.value : fallback
  } catch {
    return fallback
  }
}

export function saveSettings(path: string, value: ProviderSettings): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, path)
}

// The provider's model ids. The key is sent only to the provider, and the reply carries ids only.
export async function listModels(baseUrl: string, key: string, f: typeof fetch = fetch): Promise<string[]> {
  const res = await f(`${baseUrl}/v1/models`, {
    headers: { authorization: `Bearer ${key}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`provider answered ${res.status}`)
  const body = (await res.json()) as { data?: Array<{ id?: unknown }> }
  return (body.data ?? []).map((m) => String(m.id ?? '')).filter((id) => MODEL_PATTERN.test(id)).slice(0, 500)
}
