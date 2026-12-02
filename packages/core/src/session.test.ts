import { describe, expect, test } from 'bun:test'
import { ApprovalExpired, Session, TokenCeilingExhausted, type Executor, type ToolCall } from './session'

const call = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ id: `c-${name}`, name, args })

function fakeExecutor(outsideRoot = false): { exec: Executor; calls: string[] } {
  const calls: string[] = []
  const exec: Executor = async (c) => {
    calls.push(c.name)
    return { output: `out:${c.name}`, outsideRoot }
  }
  return { exec, calls }
}

function make(opts: { mode?: 'plan' | 'ask'; ceiling?: number; ttl?: number; outsideRoot?: boolean } = {}) {
  const { exec, calls } = fakeExecutor(opts.outsideRoot)
  const s = new Session({
    id: 'task-1',
    mode: opts.mode ?? 'ask',
    tokenCeiling: opts.ceiling ?? 1000,
    executor: exec,
    approvalTtlMs: opts.ttl,
  })
  return { s, calls }
}

describe('token ceiling', () => {
  test('charges usage and reports remaining', async () => {
    const { s } = make({ ceiling: 100 })
    const v = await s.modelCall(async () => ({ value: 'hi', tokens: 60 }))
    expect(v).toBe('hi')
    expect(s.remainingTokens).toBe(40)
  })

  test('clamps usage to the remainder and then refuses further model calls', async () => {
    const { s } = make({ ceiling: 100 })
    await s.modelCall(async () => ({ value: 1, tokens: 60 }))
    await s.modelCall(async () => ({ value: 2, tokens: 60 }))
    expect(s.remainingTokens).toBe(0)
    let invoked = false
    await expect(
      s.modelCall(async () => {
        invoked = true
        return { value: 3, tokens: 1 }
      }),
    ).rejects.toBeInstanceOf(TokenCeilingExhausted)
    expect(invoked).toBe(false)
  })

  test('invalid usage charges the whole remainder (fail closed)', async () => {
    const { s } = make({ ceiling: 50 })
    await s.modelCall(async () => ({ value: 0, tokens: Number.NaN }))
    expect(s.remainingTokens).toBe(0)
  })

  test('a zero ceiling refuses the first model call', async () => {
    const { s } = make({ ceiling: 0 })
    await expect(s.modelCall(async () => ({ value: 0, tokens: 0 }))).rejects.toBeInstanceOf(TokenCeilingExhausted)
  })

  test('concurrent model calls cannot together exceed the ceiling', async () => {
    const { s } = make({ ceiling: 100 })
    let spent = 0
    const real = async (tokens: number) => {
      spent += tokens
      return { value: tokens, tokens }
    }
    const results = await Promise.allSettled([
      s.modelCall(() => real(80)),
      s.modelCall(() => real(80)),
    ])
    expect(spent).toBeLessThanOrEqual(100)
    expect(results[0]!.status).toBe('fulfilled')
    expect(results[1]!.status).toBe('rejected')
    expect(results[1]).toMatchObject({ reason: expect.any(TokenCeilingExhausted) })
    expect(s.remainingTokens).toBe(20)
  })

  test('a thrown model call keeps its reservation (fail closed)', async () => {
    const { s } = make({ ceiling: 100 })
    await expect(
      s.modelCall(async () => {
        throw new Error('provider down')
      }),
    ).rejects.toThrow('provider down')
    expect(s.remainingTokens).toBe(0)
  })
})

describe('taint', () => {
  test('starts clean; a read result taints; sticky until a UI clear', async () => {
    const { s } = make({ mode: 'ask' })
    expect(s.tainted).toBe(false)
    await s.run(call('read_file', { path: 'a' }))
    expect(s.tainted).toBe(true)
    const w = s.run(call('write_file', { path: 'a', content: 'x' })) // carded; approve it
    expect(s.pending().length).toBe(1)
    s.resolve(s.pending()[0]!.id, true)
    await w
    // Write result is a clean-result tool, but taint is already sticky.
    expect(s.tainted).toBe(true)
    s.clearTaint('model')
    expect(s.tainted).toBe(true)
    s.clearTaint('ui')
    expect(s.tainted).toBe(false)
  })

  test('a clean write result does not taint; an outside-root write result does', async () => {
    const clean = make({ mode: 'ask' })
    const p = clean.s.run(call('write_file', { path: 'a', content: 'x' }))
    clean.s.resolve(clean.s.pending()[0]!.id, true)
    await p
    expect(clean.s.tainted).toBe(false)

    const outside = make({ mode: 'ask', outsideRoot: true })
    const q = outside.s.run(call('write_file', { path: 'a', content: 'x' }))
    outside.s.resolve(outside.s.pending()[0]!.id, true)
    await q
    expect(outside.s.tainted).toBe(true)
  })

  test('run_command output taints', async () => {
    const { s } = make({ mode: 'ask' })
    const p = s.run(call('run_command', { argv: '["ls"]' }))
    s.resolve(s.pending()[0]!.id, true)
    await p
    expect(s.tainted).toBe(true)
  })

  test('tainted write still needs a card in ask mode', async () => {
    const { s, calls } = make({ mode: 'ask' })
    await s.run(call('read_file', { path: 'a' }))
    const p = s.run(call('edit_file', { path: 'a', old: 'x', new: 'y' }))
    expect(s.pending().length).toBe(1)
    expect(calls).toEqual(['read_file'])
    s.resolve(s.pending()[0]!.id, false)
    expect(await p).toEqual({ status: 'denied', reason: 'user' })
  })
})

describe('approval queue', () => {
  test('approve runs the tool and clears the pending entry', async () => {
    const { s, calls } = make({ mode: 'ask' })
    const p = s.run(call('write_file', { path: 'a', content: 'x' }))
    const entries = s.pending()
    expect(entries.length).toBe(1)
    expect(entries[0]!.call.name).toBe('write_file')
    expect(s.resolve(entries[0]!.id, true)).toBe(true)
    expect(await p).toEqual({ status: 'ran', output: 'out:write_file' })
    expect(calls).toEqual(['write_file'])
    expect(s.pending()).toEqual([])
  })

  test('deny resolves false, never executes, and the id is single use', async () => {
    const { s, calls } = make({ mode: 'ask' })
    const p = s.run(call('write_file', { path: 'a', content: 'x' }))
    const id = s.pending()[0]!.id
    expect(s.resolve(id, false)).toBe(true)
    expect(await p).toEqual({ status: 'denied', reason: 'user' })
    expect(calls).toEqual([])
    expect(s.resolve(id, true)).toBe(false)
    expect(s.resolve('no-such-id', true)).toBe(false)
  })

  test('expiry rejects the request promise and removes the entry', async () => {
    const { s, calls } = make({ mode: 'ask', ttl: 15 })
    const p = s.request(call('run_command', { argv: '[]' }))
    expect(s.pending().length).toBe(1)
    await expect(p).rejects.toBeInstanceOf(ApprovalExpired)
    expect(s.pending()).toEqual([])
    expect(calls).toEqual([])
  })

  test('run reports an expired approval as denied and does not execute', async () => {
    const { s, calls } = make({ mode: 'ask', ttl: 15 })
    expect(await s.run(call('write_file', { path: 'a', content: 'x' }))).toEqual({
      status: 'denied',
      reason: 'expired',
    })
    expect(calls).toEqual([])
  })

  test('plan mode denies writes at the gate without queueing an approval', async () => {
    const { s, calls } = make({ mode: 'plan' })
    expect(await s.run(call('write_file', { path: 'a', content: 'x' }))).toEqual({
      status: 'denied',
      reason: 'gate',
    })
    expect(s.pending()).toEqual([])
    expect(calls).toEqual([])
  })

  test('unknown tool names are denied at the gate', async () => {
    const { s, calls } = make({ mode: 'ask' })
    expect(await s.run(call('rm_everything'))).toEqual({ status: 'denied', reason: 'gate' })
    expect(calls).toEqual([])
  })

  test('switching to plan while a write card is pending blocks the approved write', async () => {
    const { s, calls } = make({ mode: 'ask' })
    const p = s.run(call('write_file', { path: 'a', content: 'x' }))
    const id = s.pending()[0]!.id
    s.setMode('plan')
    expect(s.resolve(id, true)).toBe(true)
    expect(await p).toEqual({ status: 'denied', reason: 'gate' })
    expect(calls).toEqual([])
    expect(s.messages.some((m) => m.role === 'tool')).toBe(false)
  })
})

describe('messages and mode', () => {
  test('messages append in order; mode can be set by the UI', async () => {
    const { s } = make({ mode: 'plan' })
    s.append({ role: 'user', content: 'hello' })
    await s.run(call('search', { pattern: 'x' }))
    expect(s.messages.map((m) => m.role)).toEqual(['user', 'tool'])
    expect(s.mode).toBe('plan')
    s.setMode('ask')
    expect(s.mode).toBe('ask')
  })
})

describe('runnable tools', () => {
  test('a tool with no runner is denied at the gate, with no approval card', async () => {
    const { exec, calls } = fakeExecutor()
    const s = new Session({
      id: 'task-2',
      mode: 'ask',
      tokenCeiling: 1000,
      executor: exec,
      canExecute: (name) => name !== 'git_write',
    })
    expect(await s.run(call('git_write', { args: 'commit' }))).toEqual({ status: 'denied', reason: 'gate' })
    expect(s.pending()).toEqual([])
    expect(calls).toEqual([])
  })

  test('a runnable tool in the same session still gets its card', async () => {
    const { exec, calls } = fakeExecutor()
    const s = new Session({
      id: 'task-3',
      mode: 'ask',
      tokenCeiling: 1000,
      executor: exec,
      canExecute: (name) => name !== 'git_write',
    })
    const p = s.run(call('write_file', { path: 'a', content: 'x' }))
    expect(s.pending().length).toBe(1)
    s.resolve(s.pending()[0]!.id, true)
    expect(await p).toEqual({ status: 'ran', output: 'out:write_file' })
    expect(calls).toEqual(['write_file'])
  })
})

describe('deny list at the gate (ADR-103 rules 3 and 5)', () => {
  test('a write into .git/config in ask mode is denied and never carded', async () => {
    const { s, calls } = make({ mode: 'ask' })
    expect(await s.run(call('write_file', { path: '.git/config', content: 'x' }))).toEqual({
      status: 'denied',
      reason: 'gate',
    })
    expect(s.pending()).toEqual([])
    expect(calls).toEqual([])
  })

  test('.git segments match case-insensitively and at any depth', async () => {
    const { s, calls } = make({ mode: 'ask' })
    expect(await s.run(call('edit_file', { path: 'sub/.GIT/hooks/pre-commit', old: 'a', new: 'b' }))).toEqual({
      status: 'denied',
      reason: 'gate',
    })
    expect(s.pending()).toEqual([])
    expect(calls).toEqual([])
  })

  test('a secret path write is denied at the gate, not carded', async () => {
    const { s, calls } = make({ mode: 'ask' })
    expect(await s.run(call('write_file', { path: '.env', content: 'x' }))).toEqual({
      status: 'denied',
      reason: 'gate',
    })
    expect(s.pending()).toEqual([])
    expect(calls).toEqual([])
  })

  test('an ordinary write still gets a card', async () => {
    const { s, calls } = make({ mode: 'ask' })
    const p = s.run(call('write_file', { path: 'src/a.ts', content: 'x' }))
    expect(s.pending().length).toBe(1)
    s.resolve(s.pending()[0]!.id, true)
    expect(await p).toEqual({ status: 'ran', output: 'out:write_file' })
    expect(calls).toEqual(['write_file'])
  })
})
