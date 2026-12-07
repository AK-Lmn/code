// Keyless read connectors (ADR-133). ./connectors is a copy of flisk-sh/connectors (its code-copy.mjs): never edit it here.
// Each call sends text to the internet, so it is class 'write' (always a card) and only the declared hosts are fetched.
// @ts-ignore plain JavaScript from the connectors repo
import { call as maps } from './connectors/adapters/maps.js'
// @ts-ignore plain JavaScript from the connectors repo
import { call as weather } from './connectors/adapters/weather.js'
import mapsDef from './connectors/maps.json'
import weatherDef from './connectors/weather.json'

const CONNECTORS = [{ def: mapsDef, call: maps }, { def: weatherDef, call: weather }]
const REQUIRED: Record<string, string[]> = { maps_find_place: ['q'], maps_directions: ['from', 'to'], maps_day_out: ['near'], weather_find_place: ['name'], weather_forecast: ['latitude', 'longitude'] }

const ENTRIES = CONNECTORS.flatMap(({ def, call }) => {
  const hosts = new Set([def.origin, ...def.capabilities.map((c) => c.http.split(' ')[1])].filter((u) => u.startsWith('https://')).map((u) => new URL(u).host))
  return def.capabilities.filter((c) => c.access === 'read').map((c) => {
    const name = `${def.service}_${c.id}`
    const properties = Object.fromEntries(Object.entries(c.input).map(([k, d]) => [k, { type: 'string', description: d }]))
    const tool = { name, cls: 'write' as const, description: `${c.does} Sends the arguments to ${[...hosts].join(', ')}.`, parameters: { type: 'object', properties, required: REQUIRED[name] ?? [] } }
    return { tool, action: c.id, hosts, call }
  })
})

export const CONNECTOR_TOOLS = ENTRIES.map((e) => e.tool)
export const isConnector = (name: string): boolean => ENTRIES.some((e) => e.tool.name === name)

const list = (key: string, v: unknown): unknown => {
  if ((key !== 'kids' && key !== 'want') || typeof v !== 'string' || !v.trim().startsWith('[')) return v
  try { return JSON.parse(v) } catch { return v }
}

export async function runConnector(name: string, args: unknown, send: typeof fetch = fetch): Promise<unknown> {
  const e = ENTRIES.find((x) => x.tool.name === name)!
  const only = (url: string, init?: RequestInit) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' || !e.hosts.has(u.host)) return Promise.reject(new Error('host not declared'))
    return send(u, { ...init, redirect: 'manual' })
  }
  // Parameters are declared as strings, so a model sends '' for "not set" and a list as JSON text.
  const clean = Object.fromEntries(Object.entries((args ?? {}) as Record<string, unknown>).flatMap(([k, v]) => (v === null || (typeof v === 'string' && !v.trim()) ? [] : [[k, list(k, v)]])))
  // No env: the staging URL overrides and service bindings of the gateway do not exist here.
  return e.call({ action: e.action, args: clean, env: {}, fetch: only })
}
