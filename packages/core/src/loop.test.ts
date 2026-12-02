import { expect, test } from 'bun:test'
import { runAgent, type ChatFn } from './loop'
import type { Msg, Reply, ToolCall } from './provider'

const reply = (text: string, toolCalls: ToolCall[] = []): Reply => ({ text, toolCalls, model: 'fake' })
const call = (name: string, id = `c-${name}`): ToolCall => ({ id, name, args: {} })
const base = { messages: [{ role: 'user', content: 'hi' }] as Msg[] }

// Scripted chat: returns the next reply each turn and records what it was sent.
function scripted(replies: Reply[]) {
  const seen: { messages: Msg[]; tools: string[] }[] = []
  let i = 0
  const chat: ChatFn = async (req) => {
    seen.push({ messages: req.messages.map((m) => ({ ...m })), tools: req.tools.map((t) => t.name) })
    return replies[Math.min(i++, replies.length - 1)]
  }
  return { chat, seen }
}

test('stops when the model emits no tool calls', async () => {
  const { chat, seen } = scripted([reply('done')])
  const r = await runAgent({ ...base, chat, mode: 'ask', execute: async () => 'x', maxSteps: 5 })
  expect(r.stopReason).toBe('done')
  expect(r.text).toBe('done')
  expect(r.steps).toBe(1)
  expect(seen.length).toBe(1)
})

test('plan sends only read schemas to the model', async () => {
  const { chat, seen } = scripted([reply('ok')])
  await runAgent({ ...base, chat, mode: 'plan', execute: async () => '', maxSteps: 1 })
  expect(seen[0].tools).toEqual(['read_file', 'list_dir', 'search', 'git_read'])
})

test('plan denies a forced write call without executing it and feeds back an error result', async () => {
  let executed = 0
  const { chat, seen } = scripted([reply('', [call('write_file', 'w1')]), reply('stop')])
  const r = await runAgent({ ...base, chat, mode: 'plan', execute: async () => { executed++; return '' }, maxSteps: 3 })
  expect(executed).toBe(0)
  const toolMsg = seen[1].messages.find((m) => m.role === 'tool')!
  expect(toolMsg.tool_call_id).toBe('w1')
  expect(toolMsg.content).toContain('denied')
  expect(toolMsg.content).toContain('plan mode')
  expect(r.stopReason).toBe('done')
})

test('ask carded call runs only when approve() resolves true', async () => {
  const executed: string[] = []
  const approved: string[] = []
  const { chat } = scripted([reply('', [call('edit_file')]), reply('fin')])
  await runAgent({
    ...base, chat, mode: 'ask',
    execute: async (c) => { executed.push(c.name); return 'edited' },
    approve: async (c) => { approved.push(c.name); return true },
    maxSteps: 3,
  })
  expect(approved).toEqual(['edit_file'])
  expect(executed).toEqual(['edit_file'])
})

test('ask carded call is not executed when the user declines', async () => {
  let executed = 0
  const { chat, seen } = scripted([reply('', [call('run_command')]), reply('fin')])
  await runAgent({
    ...base, chat, mode: 'ask',
    execute: async () => { executed++; return '' },
    approve: async () => false,
    maxSteps: 3,
  })
  expect(executed).toBe(0)
  expect(seen[1].messages.find((m) => m.role === 'tool')!.content).toContain('declined')
})

test('card with no approve() injected is not executed', async () => {
  let executed = 0
  const { chat } = scripted([reply('', [call('web_fetch')]), reply('fin')])
  await runAgent({ ...base, chat, mode: 'ask', execute: async () => { executed++; return '' }, maxSteps: 3 })
  expect(executed).toBe(0)
})

test('auto read call executes without approve()', async () => {
  let approveCalls = 0
  let executed = 0
  const { chat } = scripted([reply('', [call('read_file')]), reply('fin')])
  await runAgent({
    ...base, chat, mode: 'plan',
    execute: async () => { executed++; return 'file body' },
    approve: async () => { approveCalls++; return true },
    maxSteps: 3,
  })
  expect(executed).toBe(1)
  expect(approveCalls).toBe(0)
})

test('unknown tool name is denied before the executor', async () => {
  let executed = 0
  const { chat, seen } = scripted([reply('', [call('rm_everything')]), reply('fin')])
  await runAgent({ ...base, chat, mode: 'ask', execute: async () => { executed++; return '' }, maxSteps: 3 })
  expect(executed).toBe(0)
  expect(seen[1].messages.find((m) => m.role === 'tool')!.content).toContain('denied')
})

test('executor throw becomes an error tool result and the loop continues', async () => {
  const { chat, seen } = scripted([reply('', [call('search')]), reply('fin')])
  const r = await runAgent({
    ...base, chat, mode: 'plan',
    execute: async () => { throw new Error('disk gone') },
    maxSteps: 3,
  })
  expect(seen[1].messages.find((m) => m.role === 'tool')!.content).toBe('error: disk gone')
  expect(r.stopReason).toBe('done')
})

test('stops at maxSteps when the model keeps calling tools', async () => {
  let turns = 0
  const chat: ChatFn = async () => { turns++; return reply('again', [call('list_dir', `c${turns}`)]) }
  const r = await runAgent({ ...base, chat, mode: 'plan', execute: async () => '[]', maxSteps: 3 })
  expect(turns).toBe(3)
  expect(r.stopReason).toBe('max_steps')
  expect(r.steps).toBe(3)
})

test('a read result taints the task, so a later write in ask still cards', async () => {
  const { chat } = scripted([reply('', [call('read_file')]), reply('', [call('write_file')]), reply('fin')])
  const cards: string[] = []
  const r = await runAgent({
    ...base, chat, mode: 'ask',
    execute: async () => 'content',
    approve: async (c) => { cards.push(c.name); return false },
    maxSteps: 4,
  })
  expect(cards).toEqual(['write_file'])
  expect(r.taint.tainted).toBe(true)
})

test('does not mutate the caller messages array', async () => {
  const input = [{ role: 'user', content: 'hi' }] as Msg[]
  const { chat } = scripted([reply('x')])
  await runAgent({ chat, mode: 'ask', execute: async () => '', messages: input, maxSteps: 1 })
  expect(input.length).toBe(1)
})

test('each tool message is preceded by an assistant message carrying its tool_calls', async () => {
  const { chat, seen } = scripted([reply('', [call('read_file', 'r1'), call('list_dir', 'r2')]), reply('fin')])
  await runAgent({ ...base, chat, mode: 'plan', execute: async () => 'ok', maxSteps: 3 })
  const msgs = seen[1].messages as (Msg & { tool_calls?: { id: string; type: string; function: { name: string; arguments: string } }[] })[]
  const toolIdx = msgs.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0)
  expect(toolIdx.length).toBe(2)
  for (const i of toolIdx) {
    let j = i - 1
    while (msgs[j].role === 'tool') j--
    expect(msgs[j].role).toBe('assistant')
    expect(msgs[j].tool_calls?.map((c) => c.id)).toContain(msgs[i].tool_call_id)
  }
  const assistant = msgs[toolIdx[0] - 1]
  expect(assistant.tool_calls).toEqual([
    { id: 'r1', type: 'function', function: { name: 'read_file', arguments: '{}' } },
    { id: 'r2', type: 'function', function: { name: 'list_dir', arguments: '{}' } },
  ])
})
