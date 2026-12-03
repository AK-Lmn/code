import { expect, test } from 'bun:test'
import { listCatalog } from './provider-settings'

test('listCatalog keeps clean entries, drops bad ids, sends no key', async () => {
  let seen: RequestInit | undefined
  const f = (async (url: string, init?: RequestInit) => {
    seen = init
    expect(url).toBe('https://x.test/v1/catalog')
    return new Response(JSON.stringify({ data: [
      { id: 'flisk-wolf-chat', name: 'Flisk Wolf', provider: 'flisk', providerName: 'Flisk', price: 'free', free: true, model: 'flisk-wolf-chat' },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'anthropic', providerName: 'Anthropic', price: '$$', free: false, model: 'claude-sonnet-5-5' },
      { id: 'bad id <x>', name: 'Bad' },
    ] }))
  }) as unknown as typeof fetch
  const out = await listCatalog('https://x.test', f)
  expect(out.map((m) => m.id)).toEqual(['flisk-wolf-chat', 'claude-sonnet-5-5'])
  expect(out[1].free).toBe(false)
  expect(JSON.stringify(seen?.headers ?? {})).not.toContain('uthorization')
})
