// Claude (this computer): the whole server path against scripts/fake-claude.mjs. No real claude, login or model.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { readDecisions } from '../../packages/core/src/journal'
import { startHookServer } from './agent-hook'
import { start, type Deps } from './index'

const FAKE = resolve(import.meta.dir, '../../scripts/fake-claude.mjs')
const posix = process.platform !== 'win32'
const servers: ReturnType<typeof start>[] = []
afterAll(async () => {
  for (const s of servers) {
    s.server.stop(true)
    s.approval.server.stop(true)
    await s.shutdown()
  }
})

let fakeDir: string
let root: string
let dataDir: string

beforeEach(() => {
  fakeDir = mkdtempSync(join(tmpdir(), 'fca-fake-'))
  root = mkdtempSync(join(tmpdir(), 'fca-root-'))
  dataDir = mkdtempSync(join(tmpdir(), 'fca-data-'))
  writeFileSync(join(fakeDir, 'claude'), `#!/bin/sh\nFAKE_CLAUDE_DIR='${fakeDir}' exec '${process.execPath}' '${FAKE}' "$@"\n`)
  chmodSync(join(fakeDir, 'claude'), 0o755)
})

type Step = { text: string } | { tool: string; input: Record<string, unknown>; skipHook?: boolean } | { hang: true }

function app(deps: Partial<Deps> = {}) {
  const s = start(0, {
    dataDir,
    keyPath: join(dataDir, 'key'),
    projectRoot: root,
    aiLogins: ['claude'],
    claude: { bin: join(fakeDir, 'claude'), env: { PATH: process.env.PATH, HOME: homedir(), ANTHROPIC_API_KEY: 'sk-ant-must-not-pass', CLAUDE_CODE_OAUTH_TOKEN: 'must-not-pass' } },
    approvalPollMs: 10,
    ...deps,
  })
  servers.push(s)
  const api = (path: string, method = 'GET', body?: unknown) =>
    fetch(s.url + path, { method, headers: { authorization: `Bearer ${s.token}`, origin: s.url, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const approvals = async () => {
    const r = await fetch(`${s.approval.url}/pending`, { headers: { 'x-approval-nonce': s.approval.secret } })
    return ((await r.json()) as { approvals: { approvalId: string; payloadSha256: string; payload: { tool: string; args: any } }[] }).approvals
  }
  const decide = (a: { approvalId: string; payloadSha256: string }, path: '/approve' | '/deny') =>
    fetch(s.approval.url + path, {
      method: 'POST',
      headers: { origin: s.approval.url, 'content-type': 'application/json', 'x-approval-nonce': s.approval.secret },
      body: JSON.stringify({ approvalId: a.approvalId, payloadSha256: a.payloadSha256, nonce: s.approval.secret }),
    })
  const nextCard = async () => {
    for (let i = 0; i < 500; i++) {
      const [a] = await approvals()
      if (a) return a
      await Bun.sleep(10)
    }
    throw new Error('no approval card appeared')
  }
  const task = async (mode: 'plan' | 'ask' = 'ask') => {
    await api('/api/settings', 'PUT', { active: 'claude-local' })
    return ((await (await api('/api/tasks', 'POST', { goal: { text: 'code', budget: { unit: 'steps', ceiling: 20 } }, mode })).json()) as { id: string }).id
  }
  const send = (id: string, steps: Step[]) => api(`/api/tasks/${id}/messages`, 'POST', { content: JSON.stringify({ steps }) })
  const transcript = async (id: string) => ((await (await api(`/api/tasks/${id}/messages`)).json()) as { messages: { role: string; content: string }[] }).messages
  return { s, api, approvals, decide, nextCard, task, send, transcript }
}

const jsonl = (name: string): any[] => (existsSync(join(fakeDir, name)) ? readFileSync(join(fakeDir, name), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const configure = (config: object) => writeFileSync(join(fakeDir, 'fake.json'), JSON.stringify(config))
const read = (name: string) => readFileSync(join(root, name), 'utf8')
const at = (name: string) => join(root, name)

describe('off by default', () => {
  test('without --ai-login the provider is not offered, cannot be selected, and a saved choice does not fall back', async () => {
    let upstream = 0
    const off = app({ aiLogins: [], fetch: (async () => (upstream++, new Response('{}'))) as unknown as typeof fetch })
    const status = (await (await off.api('/api/status')).json()) as { providers: { id: string }[] }
    expect(status.providers.map((p) => p.id)).toEqual(['flisk', 'opencode-go'])
    expect((await off.api('/api/settings', 'PUT', { active: 'claude-local' })).status).toBe(400)
    expect((await off.api('/api/models?provider=claude-local')).status).toBe(400)
    writeFileSync(join(dataDir, 'provider.json'), JSON.stringify({ active: 'claude-local', providers: {} }))
    const saved = app({ aiLogins: [] })
    const id = ((await (await saved.api('/api/tasks', 'POST', { goal: { text: 'x', budget: { unit: 'steps', ceiling: 5 } }, mode: 'ask' })).json()) as { id: string }).id
    const res = await saved.send(id, [])
    expect(res.status).toBe(502)
    expect(((await res.json()) as { error: string }).error).toContain('turned off')
    expect(upstream).toBe(0)
    expect(jsonl('calls.jsonl')).toEqual([])
  })
})

describe.skipIf(!posix)('a coding turn', () => {
  test('status lists the models from the connector file and takes no key', async () => {
    const a = app()
    const status = (await (await a.api('/api/status')).json()) as { providers: any[] }
    expect(status.providers.find((p) => p.id === 'claude-local')).toMatchObject({ label: 'Claude (this computer)', agent: true, hasKey: true, models: ['sonnet', 'opus', 'haiku'] })
    expect((await a.api('/api/key', 'PUT', { key: 'some-key-12345678', provider: 'claude-local' })).status).toBe(400)
  })

  test('approved writes, edits and commands happen, are journaled and undo restores the files; resume keeps the session', async () => {
    writeFileSync(at('a.txt'), 'colour: blue\n')
    const a = app()
    const id = await a.task()
    const turn = a.send(id, [
      { tool: 'Read', input: { file_path: at('a.txt') } },
      { tool: 'Edit', input: { file_path: at('a.txt'), old_string: 'blue', new_string: 'green', replace_all: false } },
      { tool: 'Write', input: { file_path: at('src/new.js'), content: 'export {}\n' } },
      { tool: 'Bash', input: { command: 'echo ran > bash.txt', timeout: 5000, description: 'mark' } },
      { text: 'All three done.' },
    ])
    const edit = await a.nextCard()
    // The card says which file, and reading needed none.
    expect(edit.payload).toMatchObject({ tool: 'Edit', args: { path: 'a.txt', old: 'blue', new: 'green', replace_all: false } })
    expect(read('a.txt')).toBe('colour: blue\n')
    await a.decide(edit, '/approve')
    const write = await a.nextCard()
    expect(write.payload).toMatchObject({ tool: 'Write', args: { path: 'src/new.js', content: 'export {}\n' } })
    await a.decide(write, '/approve')
    const bash = await a.nextCard()
    expect(bash.payload.args).toMatchObject({ command: 'echo ran > bash.txt', timeout: 5000, description: 'mark' })
    expect(typeof bash.payload.args.cwd).toBe('string')
    await a.decide(bash, '/approve')
    expect((await turn).status).toBe(201)
    expect(read('a.txt')).toBe('colour: green\n')
    expect(read('bash.txt')).toBe('ran\n')

    const lines = (await a.transcript(id)).map((m) => `${m.role}: ${m.content}`)
    expect(lines[1]).toContain('signed in with claude.ai')
    expect(lines[1]).toContain('goes to Anthropic')
    expect(lines.slice(2)).toEqual(['tool: Read a.txt', 'tool: Updated a.txt', 'tool: Wrote src/new.js', 'tool: Ran echo ran > bash.txt', 'assistant: All three done.'])
    expect(readDecisions(dataDir).filter((l) => l.type === 'claude-tool').map((l) => (l.payload as any).decision)).toEqual(['allow', 'allow', 'allow', 'allow'])

    const undone = (await (await a.api('/api/undo', 'POST', { task: id })).json()) as { status: string }
    expect(undone.status).toBe('undone')
    expect(read('a.txt')).toBe('colour: blue\n')
    expect(existsSync(at('src'))).toBe(false)

    // The command line comes from the adapter, the environment from the allow-list.
    const [preflight, main] = jsonl('calls.jsonl')
    expect(preflight.prompt).toBe('preflight')
    expect(main.args).toEqual(expect.arrayContaining(['--restricted', '--strict-mcp-config', '--permission-prompts', 'none', '--permission-mode', 'manual', '--tools', 'Read,Glob,Grep,Edit,Write,Bash']))
    expect(main.args.join(' ')).not.toMatch(/dangerously|bypassPermissions|acceptEdits|--allowedTools|--bare|--add-dir/)
    expect(main.env.filter((n: string) => /ANTHROPIC|OAUTH/.test(n))).toEqual([])
    expect(readdirSync(join(dataDir, 'claude-agent'))).toEqual([])

    expect((await a.send(id, [{ text: 'again' }])).status).toBe(201)
    const second = jsonl('calls.jsonl').at(-1)
    expect(second.args.at(-2)).toBe('--resume')
    expect(second.args.at(-1)).toBe(main.args.at(-1))
    expect(main.args.at(-2)).toBe('--session-id')
  })

  test('a denied card changes nothing', async () => {
    writeFileSync(at('a.txt'), 'blue')
    const a = app()
    const id = await a.task()
    const turn = a.send(id, [{ tool: 'Write', input: { file_path: at('a.txt'), content: 'red' } }, { tool: 'Bash', input: { command: 'touch no.txt' } }])
    await a.decide(await a.nextCard(), '/deny')
    await a.decide(await a.nextCard(), '/deny')
    expect((await turn).status).toBe(201)
    expect(read('a.txt')).toBe('blue')
    expect(existsSync(at('no.txt'))).toBe(false)
    const lines = (await a.transcript(id)).filter((m) => m.role === 'tool').map((m) => m.content)
    expect(lines).toEqual([expect.stringMatching(/^Not done: Write a\.txt \(.*did not approve/), expect.stringMatching(/^Not done: Bash touch no\.txt \(/)])
  })

  test('the mode can be changed on a task: the next turn runs in the new one and the task says so', async () => {
    const a = app()
    const id = await a.task('plan')
    const write = JSON.stringify({ steps: [{ tool: 'Write', input: { file_path: at('m.txt'), content: 'm' } }] })
    const turn = a.api(`/api/tasks/${id}/messages`, 'POST', { content: write, mode: 'ask' })
    await a.decide(await a.nextCard(), '/approve')
    expect((await turn).status).toBe(201)
    expect(read('m.txt')).toBe('m')
    const [task] = ((await (await a.api('/api/tasks')).json()) as any).tasks
    expect(task).toMatchObject({ mode: 'ask', working: false, goal: { state: 'running' } })
    expect((await a.api(`/api/tasks/${id}/messages`, 'POST', { content: write, mode: 'auto' })).status).toBe(400)
    expect((await a.api(`/api/tasks/${id}/messages`, 'POST', { content: write.replace('m.txt', 'p.txt'), mode: 'plan' })).status).toBe(201)
    expect(existsSync(at('p.txt'))).toBe(false)
  })

  test('an expired card changes nothing', async () => {
    const a = app({ approvalTtlMs: 150 })
    const id = await a.task()
    expect((await a.send(id, [{ tool: 'Write', input: { file_path: at('late.txt'), content: 'x' } }])).status).toBe(201)
    expect(existsSync(at('late.txt'))).toBe(false)
    expect(jsonl('results.jsonl')[0].content).toContain('expired')
  })

  test('plan mode, secret files, paths outside, protected folders and unknown arguments are refused without a card', async () => {
    mkdirSync(at('.claude'))
    writeFileSync(at('.env'), 'A=1')
    writeFileSync(at('real.txt'), 'r')
    symlinkSync(at('real.txt'), at('link.txt'))
    const a = app()
    const plan = await a.task('plan')
    expect((await a.send(plan, [{ tool: 'Write', input: { file_path: at('p.txt'), content: 'x' } }, { tool: 'Bash', input: { command: 'touch p2.txt' } }])).status).toBe(201)
    expect(jsonl('calls.jsonl').at(-1).args).toEqual(expect.arrayContaining(['--permission-mode', 'plan', '--tools', 'Read,Glob,Grep']))
    const ask = await a.task()
    expect(
      (await a.send(ask, [
        { tool: 'Read', input: { file_path: at('.env') } },
        { tool: 'Read', input: { file_path: '/etc/hosts' } },
        { tool: 'Glob', input: { pattern: '../*' } },
        { tool: 'Write', input: { file_path: at('.claude/settings.json'), content: '{}' } },
        { tool: 'Write', input: { file_path: at('link.txt'), content: 'z' } },
        { tool: 'Bash', input: { command: 'pwd', dangerouslyDisableSandbox: true } },
        { tool: 'Agent', input: { prompt: 'x' } },
      ])).status,
    ).toBe(201)
    expect(jsonl('results.jsonl').map((r) => r.allowed)).toEqual(Array(9).fill(false))
    expect(await a.approvals()).toEqual([])
    expect(existsSync(at('p.txt')) || existsSync(at('p2.txt')) || existsSync(at('.claude/settings.json'))).toBe(false)
  })

  test('hooks that did not load stop the run at the preflight, before the prompt is sent', async () => {
    configure({ noHooks: true })
    const a = app()
    const id = await a.task()
    const res = await a.send(id, [{ tool: 'Read', input: { file_path: at('x') } }])
    expect(res.status).toBe(502)
    expect(((await res.json()) as { error: string }).error).toContain('did not load the approval hooks')
    expect(jsonl('calls.jsonl').map((c) => c.prompt)).toEqual(['preflight'])
    expect(await a.transcript(id)).toEqual([])
  })

  test('an extra tool, an MCP server, another permission mode or a foreign plugin stops the run', async () => {
    const a = app()
    for (const [init, why] of [
      [{ tools: ['Read', 'WebFetch'] }, 'WebFetch'],
      [{ mcp_servers: [{ name: 'x' }] }, 'MCP'],
      [{ permissionMode: 'bypassPermissions' }, 'permission mode'],
      [{ plugins: [{ source: 'x@market' }] }, 'plugin'],
    ] as const) {
      configure({ init })
      const res = await a.send(await a.task(), [{ text: 'hi' }])
      expect(res.status).toBe(502)
      expect(((await res.json()) as { error: string }).error).toContain(why)
    }
    expect(jsonl('calls.jsonl').every((c) => c.prompt === 'preflight')).toBe(true)
  })

  test('a tool that ran without an approval kills the run and says so', async () => {
    writeFileSync(at('a.txt'), 'a')
    const a = app()
    const id = await a.task()
    expect((await a.send(id, [{ tool: 'Read', input: { file_path: at('a.txt') }, skipHook: true }, { hang: true }])).status).toBe(201)
    expect((await a.transcript(id)).at(-1)!.content).toContain('ran without an approval')
  })

  test('signed out or too old says what to do, and no prompt is sent', async () => {
    const a = app()
    for (const [config, why] of [[{ loggedIn: false }, 'claude auth login'], [{ version: '2.1.200' }, '2.1.295 or later']] as const) {
      configure(config)
      const res = await a.send(await a.task(), [{ text: 'hi' }])
      expect(((await res.json()) as { error: string }).error).toContain(why)
    }
    expect(jsonl('calls.jsonl')).toEqual([])
  })

  test('the home folder, or a folder above it, is refused as the project', async () => {
    for (const home of [root, join(root, 'me')]) {
      mkdirSync(home, { recursive: true })
      const a = app({ claude: { bin: join(fakeDir, 'claude'), env: { PATH: process.env.PATH, HOME: home } } })
      const res = await a.send(await a.task(), [{ text: 'hi' }])
      expect(((await res.json()) as { error: string }).error).toContain('home folder')
    }
    expect(jsonl('calls.jsonl')).toEqual([])
  })

  test('Stop ends a running turn and its process; meanwhile no second message or undo is taken', async () => {
    const a = app()
    const id = await a.task()
    const turn = a.send(id, [{ tool: 'Write', input: { file_path: at('w.txt'), content: 'w' } }, { hang: true }])
    await a.decide(await a.nextCard(), '/approve')
    for (let i = 0; i < 300 && !existsSync(at('w.txt')); i++) await Bun.sleep(10)
    expect(((await (await a.api('/api/tasks')).json()) as any).tasks[0]).toMatchObject({ canStop: true, working: true })
    expect((await a.send(id, [])).status).toBe(409)
    expect((await a.api('/api/undo', 'POST', { task: id })).status).toBe(409)
    expect(await (await a.api(`/api/tasks/${id}/stop`, 'POST', {})).json()).toEqual({ stopped: true })
    expect((await turn).status).toBe(201)
    expect((await a.transcript(id)).at(-1)!.content).toContain('Stopped by you.')
    expect(() => process.kill(jsonl('calls.jsonl').at(-1).pid, 0)).toThrow()
    expect(((await (await a.api('/api/undo', 'POST', { task: id })).json()) as any).status).toBe('undone')
    expect(existsSync(at('w.txt'))).toBe(false)
  })

  test('stopping while a card waits expires the card, and shutdown leaves no process', async () => {
    const a = app()
    const id = await a.task()
    const turn = a.send(id, [{ tool: 'Bash', input: { command: 'touch never.txt' } }, { hang: true }])
    const card = await a.nextCard()
    await a.api(`/api/tasks/${id}/stop`, 'POST', {})
    await turn
    expect((await a.decide(card, '/approve')).status).toBe(410)
    expect(existsSync(at('never.txt'))).toBe(false)
  })

  // Bun closes a quiet request after seconds by default; both the hook and the message request must outlive that.
  test('a card approved after more than 15 seconds still works', async () => {
    const a = app()
    const turn = a.send(await a.task(), [{ tool: 'Write', input: { file_path: at('slow.txt'), content: 'slow' } }])
    const card = await a.nextCard()
    await Bun.sleep(16_000)
    await a.decide(card, '/approve')
    expect((await turn).status).toBe(201)
    expect(read('slow.txt')).toBe('slow')
  }, 40_000)
})

describe('hook listener', () => {
  test('refuses a wrong token, another Host and any Origin, and never answers a call with no decision', async () => {
    const hooks = startHookServer()
    const url = `http://127.0.0.1:${hooks.port}/pre`
    const off = hooks.register('t'.repeat(64), { pre: async () => { throw new Error('boom') }, prompt: () => null })
    const post = (headers: Record<string, string>) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' })
    const auth = { authorization: `Bearer ${'t'.repeat(64)}` }
    expect((await post({})).status).toBe(403)
    expect((await post({ authorization: 'Bearer nope' })).status).toBe(403)
    expect((await post({ ...auth, origin: 'http://127.0.0.1:1' })).status).toBe(403)
    expect((await post({ ...auth, host: `localhost:${hooks.port}` })).status).toBe(403)
    expect(((await (await post(auth)).json()) as any).hookSpecificOutput.permissionDecision).toBe('deny')
    off()
    expect((await post(auth)).status).toBe(403)
    hooks.stop()
  })
})
