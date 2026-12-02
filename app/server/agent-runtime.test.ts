// Regression: a user message appended while a turn is still awaiting chat must survive into the next turn's context.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatFn } from '../../packages/core/src/loop'
import type { Reply } from '../../packages/core/src/provider'
import type { TaintState } from '../../packages/core/src/modes'
import { TaskAgent, type RuntimeOpts } from './agent-runtime'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Taint across turns: in-process scripted chat, a temp project root, no network.
const taintRoot = mkdtempSync(join(tmpdir(), 'agent-rt-taint-root-'))
const taintData = mkdtempSync(join(tmpdir(), 'agent-rt-taint-data-'))
writeFileSync(join(taintRoot, 'note.txt'), 'hello')
afterAll(() => {
  rmSync(taintRoot, { recursive: true, force: true })
  rmSync(taintData, { recursive: true, force: true })
})

const says = (text: string): Reply => ({ text, toolCalls: [], model: 'test' })
const readsNote = (): Reply => ({ text: '', toolCalls: [{ id: 'c1', name: 'read_file', args: { path: 'note.txt' } }], model: 'test' })

// Each chat call pops the next scripted reply.
function scripted(replies: Reply[]): ChatFn {
  const queue = [...replies]
  return async () => queue.shift() ?? says('(no more scripted replies)')
}

const taintOf = (agent: TaskAgent): TaintState => (agent as unknown as { taint: TaintState }).taint

describe('TaskAgent taint across turns', () => {
  test('a tainted first turn keeps taint in the second turn', async () => {
    const agent = new TaskAgent(
      { chat: scripted([readsNote(), says('read it'), says('second turn')]), root: taintRoot, dataDir: taintData, approvals: { open: () => 'appr', status: () => 'pending' }, pollMs: 1 },
      'task-taint',
      'plan',
    )

    agent.append({ role: 'user', content: 'read note.txt' })
    await agent.run()
    expect(taintOf(agent).tainted).toBe(true)

    agent.append({ role: 'user', content: 'and now something else' })
    await agent.run()
    expect(taintOf(agent).tainted).toBe(true)
  })

  test('a turn with no tool use leaves a clean task clean', async () => {
    const agent = new TaskAgent(
      { chat: scripted([says('hi'), says('still clean')]), root: taintRoot, dataDir: taintData, approvals: { open: () => 'appr', status: () => 'pending' }, pollMs: 1 },
      'task-clean',
      'plan',
    )

    agent.append({ role: 'user', content: 'hello' })
    await agent.run()
    agent.append({ role: 'user', content: 'again' })
    await agent.run()
    expect(taintOf(agent).tainted).toBe(false)
  })
})

describe('TaskAgent overlapping user messages', () => {
  test('a second user message posted during turn 1 reaches turn 2 chat context', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-rt-root-'))
    const dataDir = mkdtempSync(join(tmpdir(), 'agent-rt-data-'))
    const chatCalls: { role: string; content: unknown }[][] = []
    let agent!: TaskAgent
    let p2: Promise<void> | undefined
    let first = true
    const opts: RuntimeOpts = {
      root,
      dataDir,
      approvals: { open: () => 'appr', status: () => 'pending' },
      chat: async ({ messages }) => {
        chatCalls.push(messages.map((m) => ({ role: m.role, content: m.content })))
        if (first) {
          first = false
          // u2 arrives while turn 1 is awaiting chat, and its turn is queued behind turn 1.
          agent.append({ role: 'user', content: 'u2' })
          p2 = agent.run()
          await sleep(100)
        }
        return { text: `reply to ${messages.filter((m) => m.role === 'user').at(-1)?.content}`, toolCalls: [] }
      },
    }
    agent = new TaskAgent(opts, 'task-1', 'plan')
    agent.append({ role: 'user', content: 'u1' })
    await agent.run()
    await p2

    expect(chatCalls.length).toBe(2)
    expect(chatCalls[0]).toEqual([{ role: 'user', content: 'u1' }])
    const secondContents = chatCalls[1].map((m) => m.content)
    expect(secondContents).toContain('u2')
    expect(secondContents).toContain('u1')
  })
})

// The stored paste key has no fi- shape, so only the exact-value list (ADR-114 point 7) can mask it.
describe('TaskAgent masks the stored paste key in tool output', () => {
  test('a read_file result containing the stored key reaches the model as [redacted]', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-rt-key-root-'))
    const dataDir = mkdtempSync(join(tmpdir(), 'agent-rt-key-data-'))
    try {
      const keyPath = join(dataDir, 'key')
      const key = 'pastekey-7Q9xZr2mLq'
      writeFileSync(keyPath, key, { mode: 0o600 })
      writeFileSync(join(root, 'leak.txt'), `token=${key}`)
      const chatCalls: { role: string; content: unknown }[][] = []
      let n = 0
      const chat: ChatFn = async ({ messages }) => {
        chatCalls.push(messages.map((m) => ({ role: m.role, content: m.content })))
        n++
        if (n === 1) return { text: '', toolCalls: [{ id: 'c1', name: 'read_file', args: { path: 'leak.txt' } }], model: 'test' }
        return says('done')
      }
      const agent = new TaskAgent({ chat, root, dataDir, keyPath, approvals: { open: () => 'appr', status: () => 'pending' }, pollMs: 1 }, 'task-key', 'plan')
      agent.append({ role: 'user', content: 'read leak.txt' })
      await agent.run()

      const seen = JSON.stringify(chatCalls)
      expect(seen).not.toContain(key)
      expect(seen).toContain('[redacted]')
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})

describe('TaskAgent failed turns', () => {
  test('a rejected chat leaves no user message in model history and the next turn is clean', async () => {
    let fail = true
    const seen: string[][] = []
    const chat: ChatFn = async (req) => {
      seen.push(req.messages.map((m) => m.content))
      if (fail) throw new Error('network down')
      return says('ok')
    }
    const agent = new TaskAgent({ chat, root: taintRoot, dataDir: taintData, approvals: { open: () => 'appr', status: () => 'pending' }, pollMs: 1 }, 'task-fail', 'plan')
    agent.append({ role: 'user', content: 'first try' })
    await expect(agent.run()).rejects.toThrow('network down')
    agent.truncate(0)
    expect(agent.messages).toEqual([])

    fail = false
    agent.append({ role: 'user', content: 'retry' })
    await agent.run()
    expect(seen[1]).toEqual(['retry'])
  })
})
