import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ApiError,
  GOAL_BUDGET,
  createTask,
  getChanges,
  listApprovals,
  listMessages,
  listTasks,
  sendMessage,
  taskState,
  toApproval,
  toTask,
  undoTask,
} from './api.js'

type Seen = { url: string; init: RequestInit }

// Fake fetch: records each call and answers with the canned response. No network is ever used.
function fakeFetch(respond: (url: string) => { status?: number; body?: unknown }) {
  const seen: Seen[] = []
  const impl = async (url: string | URL | Request, init: RequestInit = {}) => {
    seen.push({ url: String(url), init })
    const { status = 200, body = null } = respond(String(url))
    return new Response(body === null ? '' : JSON.stringify(body), { status })
  }
  return { impl: impl as unknown as typeof fetch, seen }
}

describe('state and shape adapters', () => {
  test('maps goal states onto sidebar task states', () => {
    expect(taskState('running')).toBe('running')
    expect(taskState('verifying')).toBe('running')
    expect(taskState('done')).toBe('done')
    expect(taskState('stopped-budget')).toBe('stopped')
    expect(taskState('stopped-user')).toBe('stopped')
    expect(taskState('idle')).toBe('idle')
    expect(taskState(undefined)).toBe('idle')
  })

  test('turns a task summary into the sidebar input shape', () => {
    const task = toTask({ id: 't1', mode: 'plan', messages: 2, goal: { text: 'Fix login', state: 'done' } })
    expect(task).toEqual({ id: 't1', title: 'Fix login', state: 'done', goal: { text: 'Fix login', state: 'done' }, updatedAt: 0 })
    expect(toTask({ id: 't2' }).title).toBe('')
  })

  test('turns an approval row into the card input shape', () => {
    expect(toApproval({ id: 'a1', tool: 'run_command', expiresAt: 500, status: 'pending' })).toEqual({
      id: 'a1',
      call: { name: 'run_command', args: {} },
      expiresAt: 500,
    })
  })
})

describe('requests', () => {
  test('lists tasks from GET /api/tasks', async () => {
    const { impl, seen } = fakeFetch(() => ({ body: { tasks: [{ id: 'x', goal: { text: 'Hi', state: 'idle' } }] } }))
    const tasks = await listTasks(impl)
    expect(seen[0].url).toBe('/api/tasks')
    expect(tasks[0].title).toBe('Hi')
  })

  test('encodes task ids in message and query URLs', async () => {
    const { impl, seen } = fakeFetch(() => ({ body: { messages: [], approvals: [] } }))
    await listMessages(impl, 'a/b c')
    await listApprovals(impl, 'a/b c')
    expect(seen[0].url).toBe('/api/tasks/a%2Fb%20c/messages')
    expect(seen[1].url).toBe('/api/approvals?task=a%2Fb%20c')
  })

  test('keeps only pending approvals', async () => {
    const { impl } = fakeFetch(() => ({
      body: {
        approvals: [
          { id: 'p', tool: 'write_file', expiresAt: 1, status: 'pending' },
          { id: 'q', tool: 'write_file', expiresAt: 1, status: 'approved' },
        ],
      },
    }))
    const pending = await listApprovals(impl, 't')
    expect(pending.map((p) => p.id)).toEqual(['p'])
  })

  test('sends a new task with the goal budget and mode as JSON', async () => {
    const { impl, seen } = fakeFetch(() => ({ status: 201, body: { id: 'new', mode: 'ask', goal: null, messages: 0 } }))
    const created = await createTask(impl, { text: 'Refactor', mode: 'ask' })
    expect(created.id).toBe('new')
    expect(seen[0].init.method).toBe('POST')
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ goal: { text: 'Refactor', budget: GOAL_BUDGET }, mode: 'ask' })
  })

  test('posts a message body as JSON', async () => {
    const { impl, seen } = fakeFetch(() => ({ status: 201, body: { id: 't' } }))
    await sendMessage(impl, 't', 'hello')
    expect(seen[0].url).toBe('/api/tasks/t/messages')
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ content: 'hello' })
  })

  test('throws ApiError with the server message on failure', async () => {
    const { impl } = fakeFetch(() => ({ status: 404, body: { error: 'unknown task' } }))
    const err = await listMessages(impl, 'gone').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(404)
    expect(err.message).toBe('unknown task')
  })

  test('reads change summaries from GET /api/undo', async () => {
    const summary = { task: 't', files: [{ path: 'a.txt', added: 1, removed: 0 }], added: 1, removed: 0 }
    const { impl, seen } = fakeFetch(() => ({ body: summary }))
    expect(await getChanges(impl, 't')).toEqual(summary)
    expect(seen[0].url).toBe('/api/undo?task=t')
  })

  test('returns a refused undo result from the 409 body instead of throwing', async () => {
    const refused = { status: 'refused', reason: 'file changed since', summary: null }
    const { impl } = fakeFetch(() => ({ status: 409, body: refused }))
    expect(await undoTask(impl, 't')).toEqual(refused)
  })

  test('throws on an undo request that returns no result body', async () => {
    const { impl } = fakeFetch(() => ({ status: 500, body: null }))
    await expect(undoTask(impl, 't')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('static shell rules', () => {
  const dir = dirname(fileURLToPath(import.meta.url))
  const sources = readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'model.js' && !f.endsWith('.test.js'))

  test('no JavaScript in app/web writes model text through innerHTML', () => {
    for (const f of sources) {
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain('innerHTML')
    }
  })

  test('index.html has no inline script or inline style', () => {
    const html = readFileSync(join(dir, 'index.html'), 'utf8')
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/)
    expect(html).not.toMatch(/\sstyle=/)
    expect(html).toContain('<script type="module" src="./app.js">')
  })
})
