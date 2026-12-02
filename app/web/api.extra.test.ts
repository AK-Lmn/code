import { describe, expect, test } from 'bun:test'
import { ApiError, call, createTask, listApprovals, listTasks, sendMessage, undoTask } from './api.js'

type Seen = { url: string; init: RequestInit }

// Fake fetch that answers with a raw body string so error paths can return non-JSON bodies.
function rawFetch(status: number, raw: string) {
  const seen: Seen[] = []
  const impl = async (url: string | URL | Request, init: RequestInit = {}) => {
    seen.push({ url: String(url), init })
    return new Response(raw, { status })
  }
  return { impl: impl as unknown as typeof fetch, seen }
}

describe('non-2xx responses', () => {
  test('call reports ok=false with status and parsed error body, without throwing', async () => {
    const { impl } = rawFetch(503, JSON.stringify({ error: 'busy' }))
    expect(await call(impl, '/api/tasks')).toEqual({ ok: false, status: 503, body: { error: 'busy' } })
  })

  test('listTasks throws ApiError carrying the server error message and status', async () => {
    const { impl } = rawFetch(403, JSON.stringify({ error: 'forbidden' }))
    const err = await listTasks(impl).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(403)
    expect(err.message).toBe('forbidden')
  })

  test('falls back to an HTTP status message when the error body has no error field', async () => {
    const { impl } = rawFetch(400, JSON.stringify({ detail: 'nope' }))
    const err = await createTask(impl, { text: 'x', mode: 'ask' }).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.message).toBe('HTTP 400')
    expect(err.status).toBe(400)
  })

  test('falls back to an HTTP status message when the error body is not JSON', async () => {
    const { impl } = rawFetch(502, '<html>bad gateway</html>')
    const err = await sendMessage(impl, 't', 'hi').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.message).toBe('HTTP 502')
    expect(err.status).toBe(502)
  })

  test('undoTask throws ApiError on a 500 with no result body', async () => {
    const { impl } = rawFetch(500, '')
    const err = await undoTask(impl, 't').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(500)
  })
})

describe('network failure', () => {
  test('a rejected fetch propagates unchanged from call and from request wrappers', async () => {
    const boom = new TypeError('Failed to fetch')
    const impl = (async () => {
      throw boom
    }) as unknown as typeof fetch
    await expect(call(impl, '/api/tasks')).rejects.toBe(boom)
    await expect(listApprovals(impl, 't')).rejects.toBe(boom)
  })
})

describe('bad JSON', () => {
  test('a 200 with a non-JSON body yields body null and ok=true in call', async () => {
    const { impl } = rawFetch(200, 'not json at all')
    expect(await call(impl, '/api/tasks')).toEqual({ ok: true, status: 200, body: null })
  })

  test('a 200 with a non-JSON body makes listTasks reject with ApiError, not a TypeError', async () => {
    const { impl } = rawFetch(200, '<<<')
    const err = await listTasks(impl).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).not.toBeInstanceOf(TypeError)
    expect(err.status).toBe(200)
  })

  test('a 200 with a non-JSON body makes listApprovals reject with ApiError', async () => {
    const { impl } = rawFetch(200, 'oops')
    const err = await listApprovals(impl, 't').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(200)
  })

  test('listTasks maps project name and updatedAt from the task payload when present', async () => {
    const { impl } = rawFetch(200, JSON.stringify({ tasks: [{ id: 'a', goal: { text: 'x' }, project: { name: 'flisk' }, updatedAt: 42 }, { id: 'b', project: 'ops' }] }))
    const tasks = await listTasks(impl)
    expect(tasks[0]).toMatchObject({ id: 'a', project: 'flisk', updatedAt: 42 })
    expect(tasks[1]).toMatchObject({ id: 'b', project: 'ops', updatedAt: 0 })
    expect(tasks[1]).not.toHaveProperty('project', undefined)
  })
})

describe('request options', () => {
  test('forwards cookie credentials from the caller to fetch', async () => {
    const { impl, seen } = rawFetch(200, '{"tasks":[]}')
    await call(impl, '/api/tasks', { credentials: 'include' })
    expect(seen[0].init.credentials).toBe('include')
  })

  test('caller headers override defaults and JSON content-type is set only with a body', async () => {
    const { impl, seen } = rawFetch(200, '{}')
    await call(impl, '/a', { headers: { accept: 'text/plain' } })
    await call(impl, '/b', { method: 'POST', body: '{}' })
    expect(seen[0].init.headers).toEqual({ accept: 'text/plain' })
    expect(seen[1].init.headers).toEqual({ accept: 'application/json', 'content-type': 'application/json' })
  })
})
