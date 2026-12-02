// UI smoke over HTTP: the real server, the launch-token cookie, every static module the page imports, and one task round trip.
// Inference is a stub fetch. No network, no real key.
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveKey } from '../../packages/core/src/keystore'
import { start } from './index'

const dataDir = mkdtempSync(join(tmpdir(), 'fcui-data-'))
const keyPath = join(dataDir, 'key')
saveKey(keyPath, 'fi-ui-test-key-123456')
const stubFetch = (async () => Response.json({ model: 'flisk-wolf-chat', choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] })) as unknown as typeof fetch
const s = start(0, { keyPath, dataDir, projectRoot: dataDir, approvalPollMs: 10, fetch: stubFetch })
afterAll(() => {
  s.server.stop(true)
  s.approval.server.stop(true)
})

test('UI loads with the launch cookie, every imported module is 200, and a task is listed', async () => {
  const ex = await fetch(`${s.url}/session`, {
    method: 'POST',
    headers: { origin: s.url, 'content-type': 'application/json' },
    body: JSON.stringify({ token: s.session.launchToken }),
  })
  expect(ex.status).toBe(200)
  const cookie = (ex.headers.get('set-cookie') ?? '').split(';')[0]

  const index = await fetch(`${s.url}/index.html`)
  expect(index.status).toBe(200)
  const html = await index.text()
  const queue = [...html.matchAll(/<script[^>]*src="\.\/([^"]+)"/g)].map((m) => m[1])
  const seen = new Set<string>()
  while (queue.length > 0) {
    const name = queue.shift() as string
    if (seen.has(name)) continue
    seen.add(name)
    const res = await fetch(`${s.url}/${name}`)
    expect(res.status).toBe(200)
    const src = await res.text()
    for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s*['"]\.\/([^'"]+)['"]|import\s*['"]\.\/([^'"]+)['"]/g)) {
      queue.push(m[1] ?? m[2])
    }
  }
  expect(seen.has('app.js')).toBe(true)

  const created = await fetch(`${s.url}/api/tasks`, {
    method: 'POST',
    headers: { cookie, origin: s.url, 'content-type': 'application/json' },
    body: JSON.stringify({ goal: { text: 'ui smoke goal', budget: { unit: 'steps', ceiling: 5 } }, mode: 'ask' }),
  })
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }

  const listed = await fetch(`${s.url}/api/tasks`, { headers: { cookie } })
  expect(listed.status).toBe(200)
  const body = (await listed.json()) as { tasks: { id: string }[] }
  expect(body.tasks.some((t) => t.id === id)).toBe(true)
})
