import { describe, expect, test } from 'bun:test'
import {
  allChecked,
  checkItem,
  createGoal,
  exhaust,
  GoalError,
  isTerminal,
  recordVerify,
  requestVerify,
  spend,
  start,
  stop,
  type Goal,
  type GoalState,
  type VerifyResult,
} from './goal'
import { parseDone, runGoal, type RunGoalDeps } from './goal-runner'
import type { ChatFn } from './loop'
import type { Msg, Reply, ToolCall } from './provider'

const CHECKLIST = [
  { id: 'a', label: 'write parser' },
  { id: 'b', label: 'write tests' },
]

function make(over: { verify?: string[]; checklist?: boolean; ceiling?: number } = {}): Goal {
  return createGoal({
    text: '  add a parser  ',
    checklist: over.checklist === false ? undefined : CHECKLIST,
    verify: over.verify,
    budget: { unit: 'steps', ceiling: over.ceiling ?? 10 },
  })
}

// Builds a goal in the requested state through legal transitions only.
function inState(state: GoalState): Goal {
  const g = make({ verify: ['bun', 'test'] })
  if (state === 'idle') return g
  const running = start(g)
  if (state === 'running') return running
  if (state === 'stopped-user') return stop(running)
  if (state === 'stopped-budget') return exhaust(running)
  const ticked = checkItem(checkItem(running, 'a'), 'b')
  if (state === 'verifying') return requestVerify(ticked)
  return recordVerify(requestVerify(ticked), { passed: true })
}

const ALL_STATES: readonly GoalState[] = [
  'idle',
  'running',
  'verifying',
  'done',
  'stopped-budget',
  'stopped-user',
]

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(GoalError)
    return (err as GoalError).code
  }
  throw new Error('expected a throw')
}

describe('createGoal', () => {
  test('starts idle with trimmed text, unchecked items, and a fresh budget', () => {
    const g = make({ verify: ['bun', 'test'] })
    expect(g.state).toBe('idle')
    expect(g.text).toBe('add a parser')
    expect(g.checklist.map((i) => [i.id, i.label, i.done])).toEqual([
      ['a', 'write parser', false],
      ['b', 'write tests', false],
    ])
    expect(g.verify).toEqual(['bun', 'test'])
    expect(g.budget).toEqual({ unit: 'steps', budget: { ceiling: 10, used: 0 } })
    expect(g.lastVerify).toBeNull()
  })

  test('verify is null and checklist is empty when omitted', () => {
    const g = createGoal({ text: 'x', budget: { unit: 'tokens', ceiling: 5 } })
    expect(g.verify).toBeNull()
    expect(g.checklist).toEqual([])
  })

  test('copies the argv array', () => {
    const argv = ['bun', 'test']
    const g = make({ verify: argv })
    argv.push('--bail')
    expect(g.verify).toEqual(['bun', 'test'])
  })

  const b = { unit: 'steps' as const, ceiling: 1 }
  test.each([
    ['empty text', { text: '  ', budget: b }],
    ['duplicate id', { text: 'x', checklist: [{ id: 'a', label: '1' }, { id: 'a', label: '2' }], budget: b }],
    ['blank label', { text: 'x', checklist: [{ id: 'a', label: ' ' }], budget: b }],
    ['empty argv', { text: 'x', verify: [], budget: b }],
    ['empty arg', { text: 'x', verify: ['bun', ''], budget: b }],
    ['bad unit', { text: 'x', budget: { unit: 'minutes' as never, ceiling: 1 } }],
    ['negative ceiling', { text: 'x', budget: { unit: 'steps' as const, ceiling: -1 } }],
    ['missing text', { budget: b } as never],
    ['non-string text', { text: 42, budget: b } as never],
    ['missing budget', { text: 'x' } as never],
    ['non-object checklist item', { text: 'x', checklist: [null], budget: b } as never],
    ['non-string checklist label', { text: 'x', checklist: [{ id: 'a', label: 7 }], budget: b } as never],
  ])('rejects %s with invalid-input', (_name, input) => {
    expect(codeOf(() => createGoal(input))).toBe('invalid-input')
  })
})

describe('start', () => {
  test('idle -> running and does not mutate the input', () => {
    const g = make()
    expect(start(g).state).toBe('running')
    expect(g.state).toBe('idle')
  })

  test('is rejected from every non-idle state', () => {
    for (const s of ALL_STATES.filter((x) => x !== 'idle')) {
      expect(codeOf(() => start(inState(s)))).toBe('invalid-transition')
    }
  })
})

describe('checkItem', () => {
  test('ticks an item while idle, and ticks or unticks while running', () => {
    const idle = checkItem(make(), 'a')
    expect(idle.state).toBe('idle')
    expect(idle.checklist[0]?.done).toBe(true)
    const running = checkItem(start(make()), 'a')
    expect(running.checklist[0]?.done).toBe(true)
    expect(checkItem(running, 'a', false).checklist[0]?.done).toBe(false)
  })

  test('unknown id throws unknown-item', () => {
    expect(codeOf(() => checkItem(start(make()), 'zzz'))).toBe('unknown-item')
  })

  test('is rejected while verifying and in terminal states', () => {
    for (const s of ['verifying', 'done', 'stopped-budget', 'stopped-user'] as const) {
      expect(codeOf(() => checkItem(inState(s), 'a'))).toBe('invalid-transition')
    }
  })
})

describe('requestVerify', () => {
  test('running -> verifying when a verify command exists', () => {
    const g = requestVerify(checkItem(checkItem(start(make({ verify: ['bun'] })), 'a'), 'b'))
    expect(g.state).toBe('verifying')
  })

  test('running -> done when there is no verify command', () => {
    const g = requestVerify(checkItem(checkItem(start(make()), 'a'), 'b'))
    expect(g.state).toBe('done')
    expect(isTerminal(g)).toBe(true)
  })

  test('an empty checklist with no verify command completes immediately', () => {
    expect(requestVerify(start(make({ checklist: false }))).state).toBe('done')
  })

  test('rejects an open item with incomplete-checklist', () => {
    const g = checkItem(start(make({ verify: ['bun'] })), 'a')
    expect(codeOf(() => requestVerify(g))).toBe('incomplete-checklist')
  })

  test('is rejected from every state except running', () => {
    for (const s of ['idle', 'verifying', 'done', 'stopped-budget', 'stopped-user'] as const) {
      expect(codeOf(() => requestVerify(inState(s)))).toBe('invalid-transition')
    }
  })
})

describe('recordVerify', () => {
  test('a pass moves verifying -> done and stores the result', () => {
    const g = recordVerify(inState('verifying'), { passed: true, detail: 'all green' })
    expect(g.state).toBe('done')
    expect(g.lastVerify).toEqual({ passed: true, detail: 'all green' })
  })

  test('a failure moves verifying -> running so the agent can continue', () => {
    const g = recordVerify(inState('verifying'), { passed: false, detail: '2 failures' })
    expect(g.state).toBe('running')
    expect(g.lastVerify).toEqual({ passed: false, detail: '2 failures' })
    expect(requestVerify(g).state).toBe('verifying')
  })

  test('is rejected from every state except verifying', () => {
    for (const s of ['idle', 'running', 'done', 'stopped-budget', 'stopped-user'] as const) {
      expect(codeOf(() => recordVerify(inState(s), { passed: true }))).toBe('invalid-transition')
    }
  })

  test('cannot pass when the checklist is incomplete', () => {
    const v = inState('verifying')
    const unticked = { ...v, checklist: v.checklist.map((i) => ({ ...i, done: false })) }
    expect(codeOf(() => recordVerify(unticked, { passed: true }))).toBe('incomplete-checklist')
  })
})

describe('spend and budget exhaustion', () => {
  test('spend charges the budget while running and verifying', () => {
    const g = spend(spend(start(make({ ceiling: 3 })), 1), 2)
    expect(g.budget.budget).toEqual({ ceiling: 3, used: 3 })
    expect(spend(inState('verifying'), 1).budget.budget.used).toBe(1)
  })

  test('spend over the ceiling throws budget-exceeded and leaves the goal unchanged', () => {
    const g = spend(start(make({ ceiling: 2 })), 1)
    expect(codeOf(() => spend(g, 2))).toBe('budget-exceeded')
    expect(g.budget.budget.used).toBe(1)
  })

  test('spend is rejected from idle and terminal states', () => {
    for (const s of ['idle', 'done', 'stopped-budget', 'stopped-user'] as const) {
      expect(codeOf(() => spend(inState(s), 1))).toBe('invalid-transition')
    }
  })

  test('exhaust moves running or verifying -> stopped-budget', () => {
    expect(exhaust(start(make())).state).toBe('stopped-budget')
    expect(exhaust(inState('verifying')).state).toBe('stopped-budget')
  })

  test('exhaust is rejected from idle and terminal states', () => {
    for (const s of ['idle', 'done', 'stopped-budget', 'stopped-user'] as const) {
      expect(codeOf(() => exhaust(inState(s)))).toBe('invalid-transition')
    }
  })

  test('a fully spent budget refuses more spend and can still be stopped by exhaust', () => {
    const spent = spend(start(make({ ceiling: 1 })), 1)
    expect(codeOf(() => spend(spent, 1))).toBe('budget-exceeded')
    expect(exhaust(spent).state).toBe('stopped-budget')
  })
})

describe('stop', () => {
  test.each(['idle', 'running', 'verifying'] as const)('%s -> stopped-user', (s) => {
    expect(stop(inState(s)).state).toBe('stopped-user')
  })

  test.each(['done', 'stopped-budget', 'stopped-user'] as const)('rejected from %s', (s) => {
    expect(codeOf(() => stop(inState(s)))).toBe('invalid-transition')
  })
})

describe('terminal states and helpers', () => {
  test('isTerminal is true only for done and the two stopped states', () => {
    for (const s of ['idle', 'running', 'verifying'] as const) expect(isTerminal(inState(s))).toBe(false)
    for (const s of ['done', 'stopped-budget', 'stopped-user'] as const) {
      expect(isTerminal(inState(s))).toBe(true)
    }
  })

  test('allChecked is true for an empty checklist and only after every item is ticked', () => {
    expect(allChecked(make({ checklist: false }))).toBe(true)
    expect(allChecked(make())).toBe(false)
    expect(allChecked(checkItem(checkItem(make(), 'a'), 'b'))).toBe(true)
  })
})

describe('full paths', () => {
  test('fail then pass: idle -> running -> verifying -> running -> verifying -> done', () => {
    let g = start(make({ verify: ['bun', 'test'], ceiling: 5 }))
    g = requestVerify(checkItem(checkItem(g, 'a'), 'b'))
    g = recordVerify(g, { passed: false })
    expect(g.state).toBe('running')
    g = recordVerify(requestVerify(g), { passed: true })
    expect(g.state).toBe('done')
  })

  test('budget runs out during verify and the goal stops', () => {
    let g = spend(start(make({ verify: ['bun'], ceiling: 2 })), 2)
    g = requestVerify(checkItem(checkItem(g, 'a'), 'b'))
    expect(codeOf(() => spend(g, 1))).toBe('budget-exceeded')
    expect(exhaust(g).state).toBe('stopped-budget')
  })
})

const reply = (text: string, toolCalls: ToolCall[] = []): Reply => ({ text, toolCalls, model: 'fake' })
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
