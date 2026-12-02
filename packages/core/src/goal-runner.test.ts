import { describe, expect, test } from 'bun:test'
import { parseDone, runGoal, type RunGoalDeps } from './goal-runner'
import type { ChatFn } from './loop'
import type { Msg, Reply, ToolCall } from './provider'
import type { VerifyResult } from './goal'

const reply = (text: string, toolCalls: ToolCall[] = []): Reply => ({ text, toolCalls, model: 'fake' })
const CHECKLIST = [
  { id: 'a', label: 'write parser' },
  { id: 'b', label: 'write tests' },
]

// Scripted chat: returns the next reply per call, records the messages and tool names each call saw.
function scripted(replies: Reply[], hook?: (i: number) => void) {
  const seen: { messages: Msg[]; tools: string[] }[] = []
  let i = 0
  const chat: ChatFn = async (req) => {
    hook?.(i)
    seen.push({ messages: req.messages.map((m) => ({ ...m })), tools: req.tools.map((t) => t.name) })
    return replies[Math.min(i++, replies.length - 1)]
  }
  return { chat, seen }
}

// Fake verify: returns queued results and records every argv it was given.
function fakeVerify(results: VerifyResult[]) {
  const argvs: (readonly string[])[] = []
  let i = 0
  const verify: RunGoalDeps['verify'] = async (argv) => {
    argvs.push(argv)
    return results[Math.min(i++, results.length - 1)]
  }
  return { verify, argvs }
}

function deps(over: Partial<RunGoalDeps> & { chat: ChatFn }): RunGoalDeps {
  return {
    input: {
      text: 'add a parser',
      checklist: CHECKLIST,
      verify: ['bun', 'test'],
      budget: { unit: 'steps', ceiling: 20 },
    },
    mode: 'ask',
    execute: async () => 'ok',
    verify: fakeVerify([{ passed: true }]).verify,
    ...over,
  }
}

describe('parseDone', () => {
  test('reads DONE lines and ignores other text, repeats collapse', () => {
    expect(parseDone('did X\nDONE: a\n  DONE: b  \nDONE: a\nDONE a')).toEqual(['a', 'b'])
  })
  test('empty when no DONE lines', () => {
    expect(parseDone('nothing finished')).toEqual([])
  })
})

describe('runGoal', () => {
  test('done: plan, act ticks every item, verify passes with the configured argv', async () => {
    const { chat } = scripted([reply('plan text'), reply('DONE: a\nDONE: b')])
    const v = fakeVerify([{ passed: true }])
    const r = await runGoal(deps({ chat, verify: v.verify }))
    expect(r.outcome).toBe('done')
    expect(r.goal.state).toBe('done')
    expect(r.goal.checklist.every((i) => i.done)).toBe(true)
    expect(r.plan).toBe('plan text')
    expect(v.argvs).toEqual([['bun', 'test']])
    expect(r.goal.lastVerify).toEqual({ passed: true })
    expect(r.rounds.map((x) => x.phase)).toEqual(['plan', 'act', 'verify'])
    expect(r.rounds[1].checked).toEqual(['a', 'b'])
  })

  test('done without verify when the goal has no verify command', async () => {
    const { chat } = scripted([reply('plan'), reply('DONE: a\nDONE: b')])
    const v = fakeVerify([{ passed: false }])
    const r = await runGoal(
      deps({ chat, verify: v.verify, input: { text: 'g', checklist: CHECKLIST, budget: { unit: 'steps', ceiling: 9 } } }),
    )
    expect(r.outcome).toBe('done')
    expect(v.argvs).toEqual([])
    expect(r.goal.lastVerify).toBeNull()
  })

  test('failed verify returns to running; the next act round is told why and can finish', async () => {
    const { chat, seen } = scripted([
      reply('plan'),
      reply('DONE: a\nDONE: b'),
      reply('fixed it', []),
    ])
    const v = fakeVerify([{ passed: false, detail: 'tests red' }, { passed: true }])
    const r = await runGoal(deps({ chat, verify: v.verify }))
    expect(r.outcome).toBe('done')
    expect(v.argvs.length).toBe(2)
    const lastPrompt = seen[2].messages.filter((m) => m.role === 'user').pop()!.content
    expect(lastPrompt).toContain('Verify failed: tests red')
    expect(r.rounds.filter((x) => x.phase === 'verify').length).toBe(2)
  })

  test('plan round runs in plan mode (no write tools), act round in the given mode', async () => {
    const { chat, seen } = scripted([reply('plan'), reply('DONE: a\nDONE: b')])
    await runGoal(deps({ chat, verify: fakeVerify([{ passed: true }]).verify }))
    expect(seen[0].tools).not.toContain('write_file')
    expect(seen[1].tools).toContain('write_file')
  })

  test('unknown and already-ticked ids are ignored', async () => {
    const { chat } = scripted([reply('plan'), reply('DONE: zzz\nDONE: a'), reply('DONE: a\nDONE: b')])
    const r = await runGoal(deps({ chat }))
    expect(r.rounds[1].checked).toEqual(['a'])
    expect(r.rounds[2].checked).toEqual(['b'])
    expect(r.outcome).toBe('done')
  })

  test('steps ceiling: stops at stopped-budget once the rounds are used up', async () => {
    const { chat } = scripted([reply('plan'), reply('working')])
    const r = await runGoal(
      deps({ chat, input: { text: 'g', checklist: CHECKLIST, budget: { unit: 'steps', ceiling: 2 } } }),
    )
    expect(r.outcome).toBe('stopped-budget')
    expect(r.goal.budget.budget.used).toBe(2)
    expect(r.rounds.length).toBe(2)
  })

  test('tokens ceiling: a round that overshoots stops at stopped-budget and is not charged', async () => {
    const big = 'x'.repeat(400) // 100 tokens
    const { chat } = scripted([reply(big)])
    const r = await runGoal(
      deps({ chat, input: { text: 'g', checklist: CHECKLIST, budget: { unit: 'tokens', ceiling: 5 } } }),
    )
    expect(r.outcome).toBe('stopped-budget')
    expect(r.goal.budget.budget.used).toBe(0)
    expect(r.rounds[0].tokens).toBeGreaterThanOrEqual(100)
  })

  test('tokens ceiling: rounds are charged by estimated tokens and the total is tracked', async () => {
    const { chat } = scripted([reply('a'.repeat(40)), reply('DONE: a\nDONE: b')])
    const r = await runGoal(
      deps({ chat, input: { text: 'g', checklist: CHECKLIST, verify: ['t'], budget: { unit: 'tokens', ceiling: 1000 } } }),
    )
    expect(r.outcome).toBe('done')
    const total = r.rounds.reduce((n, x) => n + x.tokens, 0)
    expect(r.goal.budget.budget.used).toBe(total)
  })

  test('maxRounds caps a goal the model never finishes', async () => {
    const { chat } = scripted([reply('still going')])
    const r = await runGoal(deps({ chat, maxRounds: 2 }))
    expect(r.outcome).toBe('stopped-budget')
    expect(r.rounds.length).toBe(2)
  })

  test('abort before the first round stops with stopped-user and never calls chat', async () => {
    const ctl = new AbortController()
    ctl.abort()
    const { chat, seen } = scripted([reply('plan')])
    const r = await runGoal(deps({ chat, signal: ctl.signal }))
    expect(r.outcome).toBe('stopped-user')
    expect(seen.length).toBe(0)
    expect(r.goal.state).toBe('stopped-user')
  })

  test('abort during a round stops with stopped-user before the next round', async () => {
    const ctl = new AbortController()
    const { chat, seen } = scripted([reply('plan'), reply('working')], (i) => {
      if (i === 1) ctl.abort()
    })
    const r = await runGoal(deps({ chat, signal: ctl.signal }))
    expect(r.outcome).toBe('stopped-user')
    expect(seen.length).toBe(2)
  })

  test('declined card calls are not executed', async () => {
    const write: ToolCall = { id: 'w1', name: 'write_file', args: {} }
    let executed = 0
    const { chat } = scripted([reply('plan'), reply('', [write]), reply('DONE: a\nDONE: b')])
    const r = await runGoal(
      deps({
        chat,
        execute: async () => {
          executed++
          return 'ok'
        },
        approve: async () => false,
      }),
    )
    expect(executed).toBe(0)
    expect(r.outcome).toBe('done')
  })

  test('clock is injected and stamps every round', async () => {
    let t = 100
    const { chat } = scripted([reply('plan'), reply('DONE: a\nDONE: b')])
    const r = await runGoal(deps({ chat, clock: () => (t += 10) }))
    expect(r.rounds.map((x) => x.at)).toEqual([110, 120, 130])
  })
})
