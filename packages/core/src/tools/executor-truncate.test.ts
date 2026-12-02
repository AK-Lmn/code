import { describe, expect, test } from 'bun:test'
import { CLEAN } from '../modes'
import type { ToolCall } from '../session'
import { createExecutor, type ExecutorState } from './executor'
import { markerFor, truncateOutput } from './truncate'
import type { ToolEnv } from './registry'

// Unknown tool names fail inside the executor without touching env, so no IO happens here.
const env = {} as ToolEnv
const state = (): ExecutorState => ({ mode: 'ask', taint: CLEAN })
const call = (name: string): ToolCall => ({ id: 'c1', name, args: {} })
const raw = JSON.stringify({ ok: false, error: 'denied by gate: no_such_tool in ask mode' })

describe('executor truncate hook', () => {
  test('without a hook the outcome is unchanged', async () => {
    const out = await createExecutor({ env, state })(call('no_such_tool'))
    expect(out).toEqual({ output: raw })
  })

  test('with a hook the output is passed through it', async () => {
    const out = await createExecutor({ env, state, truncate: (o) => truncateOutput(o, 10).text })(call('no_such_tool'))
    expect(out.output).toBe('{"ok":fals' + markerFor(raw.length - 10))
  })

  test('a hook result replaces the output and keeps the outcome shape', async () => {
    const out = await createExecutor({ env, state, truncate: () => 'cut' })(call('no_such_tool'))
    expect(out).toEqual({ output: 'cut' })
  })
})
