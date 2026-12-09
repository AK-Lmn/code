import { expect, test } from 'bun:test'
import { IMAGE_TOKENS, OMITTED_NOTE, estimateTokens, fitToBudget, runAgent, type ChatFn } from './loop'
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
  const r = await runAgent({ ...base, chat, execute: async () => 'x', maxSteps: 5 })
  expect(r.stopReason).toBe('done')
  expect(r.text).toBe('done')
  expect(r.steps).toBe(1)
  expect(seen.length).toBe(1)
})

test('every tool is offered to the model', async () => {
  const { chat, seen } = scripted([reply('ok')])
  await runAgent({ ...base, chat, execute: async () => '', maxSteps: 1 })
  expect(seen[0].tools).toContain('write_file')
})

test('ask carded call runs only when approve() resolves true', async () => {
  const executed: string[] = []
  const approved: string[] = []
  const { chat } = scripted([reply('', [call('edit_file')]), reply('fin')])
  await runAgent({
    ...base, chat, 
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
    ...base, chat, 
    execute: async () => { executed++; return '' },
    approve: async () => false,
    maxSteps: 3,
  })
  expect(executed).toBe(0)
  expect(seen[1].messages.find((m) => m.role === 'tool')!.content).toContain('declined')
})

test('a refusal Flisk Code made itself does not claim the person declined', async () => {
  const { chat, seen } = scripted([reply('', [call('run_command')]), reply('fin')])
  await runAgent({
    ...base, chat,
    execute: async () => '',
    approve: async () => ({ note: 'Send it in smaller pieces.', system: true }),
    maxSteps: 3,
  })
  const tool = seen[1].messages.find((m) => m.role === 'tool')!.content as string
  expect(tool).toContain('the person was not asked')
  expect(tool).toContain('smaller pieces')
  expect(tool).not.toContain('the user did not approve')
})

test('card with no approve() injected is not executed', async () => {
  let executed = 0
  const { chat } = scripted([reply('', [call('web_fetch')]), reply('fin')])
  await runAgent({ ...base, chat, execute: async () => { executed++; return '' }, maxSteps: 3 })
  expect(executed).toBe(0)
})

test('auto read call executes without approve()', async () => {
  let approveCalls = 0
  let executed = 0
  const { chat } = scripted([reply('', [call('read_file')]), reply('fin')])
  await runAgent({
    ...base, chat, 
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
  await runAgent({ ...base, chat, execute: async () => { executed++; return '' }, maxSteps: 3 })
  expect(executed).toBe(0)
  expect(seen[1].messages.find((m) => m.role === 'tool')!.content).toContain('denied')
})

test('executor throw becomes an error tool result and the loop continues', async () => {
  const { chat, seen } = scripted([reply('', [call('search')]), reply('fin')])
  const r = await runAgent({
    ...base, chat, 
    execute: async () => { throw new Error('disk gone') },
    maxSteps: 3,
  })
  expect(seen[1].messages.find((m) => m.role === 'tool')!.content).toBe('error: disk gone')
  expect(r.stopReason).toBe('done')
})

test('stops at maxSteps when the model keeps calling tools', async () => {
  let turns = 0
  const chat: ChatFn = async () => { turns++; return reply('again', [call('list_dir', `c${turns}`)]) }
  const r = await runAgent({ ...base, chat, execute: async () => '[]', maxSteps: 3 })
  expect(turns).toBe(3)
  expect(r.stopReason).toBe('max_steps')
  expect(r.steps).toBe(3)
})

test('a read result taints the task, so a later write in ask still cards', async () => {
  const { chat } = scripted([reply('', [call('read_file')]), reply('', [call('write_file')]), reply('fin')])
  const cards: string[] = []
  const r = await runAgent({
    ...base, chat, 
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
  await runAgent({ chat, execute: async () => '', messages: input, maxSteps: 1 })
  expect(input.length).toBe(1)
})

test('each tool message is preceded by an assistant message carrying its tool_calls', async () => {
  const { chat, seen } = scripted([reply('', [call('read_file', 'r1'), call('list_dir', 'r2')]), reply('fin')])
  await runAgent({ ...base, chat, execute: async () => 'ok', maxSteps: 3 })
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

test('approve that rejects (ApprovalExpired) is a decline, and the run still completes', async () => {
  let executed = 0
  const { chat, seen } = scripted([reply('', [call('run_command', 'a1')]), reply('fin')])
  const r = await runAgent({
    ...base, chat, 
    execute: async () => { executed++; return '' },
    approve: async () => { throw new Error('ApprovalExpired') },
    maxSteps: 3,
  })
  expect(executed).toBe(0)
  expect(r.stopReason).toBe('done')
  expect(r.text).toBe('fin')
  const toolMsg = seen[1].messages.find((m) => m.role === 'tool')!
  expect(toolMsg.tool_call_id).toBe('a1')
  expect(toolMsg.content).toContain('declined')
})

// Path-argument calls: the deny list must see args.path before any card or execute.
const pathCall = (name: string, path: string, id = `p-${name}`): ToolCall => ({ id, name, args: { path } })

test('ask: a write to .git/config never reaches execute, even when approve() returns true', async () => {
  let executed = 0
  const { chat } = scripted([reply('', [pathCall('write_file', '.git/config')]), reply('fin')])
  const r = await runAgent({
    ...base, chat, 
    execute: async () => { executed++; return '' },
    approve: async () => true,
    maxSteps: 3,
  })
  expect(executed).toBe(0)
  expect(r.stopReason).toBe('done')
})

test('ask: an edit to .git/hooks/pre-commit is denied before the card, so approve() is never asked', async () => {
  let executed = 0
  let asked = 0
  const { chat, seen } = scripted([reply('', [pathCall('edit_file', '.git/hooks/pre-commit')]), reply('fin')])
  await runAgent({
    ...base, chat, 
    execute: async () => { executed++; return '' },
    approve: async () => { asked++; return true },
    maxSteps: 3,
  })
  expect(executed).toBe(0)
  expect(asked).toBe(0)
  expect(seen[1].messages.find((m) => m.role === 'tool')!.content).toContain('denied')
})

test('a secret path (.env) is denied by the denyPath hook even when approve() returns true', async () => {
  let executed = 0
  const denied: string[] = []
  const denyPath = (c: ToolCall) => {
    const p = (c.args as { path?: string }).path ?? ''
    const hit = /(^|\/)\.env(\.|$)/.test(p)
    if (hit) denied.push(c.name)
    return hit
  }
  const { chat } = scripted([reply('', [pathCall('write_file', '.env')]), reply('fin')])
  await runAgent({
    ...base, chat, 
    execute: async () => { executed++; return '' },
    approve: async () => true,
    denyPath,
    maxSteps: 3,
  })
  expect(executed).toBe(0)
  expect(denied).toEqual(['write_file'])
})

test('a secret path read is denied by denyPath (reads are denied too)', async () => {
  let executed = 0
  const { chat } = scripted([reply('', [pathCall('read_file', 'config/.env')]), reply('fin')])
  await runAgent({
    ...base, chat, 
    execute: async () => { executed++; return 'SECRET=1' },
    denyPath: (c) => /(^|\/)\.env(\.|$)/.test((c.args as { path?: string }).path ?? ''),
    maxSteps: 3,
  })
  expect(executed).toBe(0)
})

test('a read under .git still runs (the .git rule covers writes and shell only)', async () => {
  let executed = 0
  const { chat } = scripted([reply('', [pathCall('read_file', '.git/config')]), reply('fin')])
  await runAgent({ ...base, chat, execute: async () => { executed++; return '[core]' }, maxSteps: 3 })
  expect(executed).toBe(1)
})

// Token budget (chars/4): the model sees a trimmed view, the result keeps the full history.
const big = 'x'.repeat(400) // 100 tokens
const toolPair = (id: string): Msg[] => [
  { role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: '{}' } }] } as Msg,
  { role: 'tool', content: big, tool_call_id: id },
]

test('fitToBudget keeps system, first user and last unit, drops oldest tool results, one note', () => {
  const msgs: Msg[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'task' },
    ...toolPair('a'), ...toolPair('b'), ...toolPair('c'),
    { role: 'assistant', content: 'latest' },
  ]
  const out = fitToBudget(msgs, 260)
  expect(out.map((m) => m.role)).toEqual(['system', 'user', 'user', 'assistant', 'tool', 'assistant', 'tool', 'assistant'])
  expect(out.filter((m) => m.content === OMITTED_NOTE).length).toBe(1)
  expect(out.at(-1)!.content).toBe('latest')
  expect(out.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual(['b', 'c'])
})

test('fitToBudget returns the messages unchanged when under budget', () => {
  const msgs: Msg[] = [{ role: 'user', content: 'hi' }, ...toolPair('a')]
  expect(fitToBudget(msgs, 1000)).toEqual(msgs)
})

test('runAgent sends the trimmed view to chat but returns the full history', async () => {
  const { chat, seen } = scripted([reply('', [call('read_file', 'r1')]), reply('', [call('read_file', 'r2')]), reply('fin')])
  const r = await runAgent({
    ...base, chat, execute: async () => big, tokenBudget: 200, maxSteps: 4,
  })
  expect(seen[2].messages.map((m) => m.role)).toEqual(['user', 'user', 'assistant', 'tool'])
  expect(seen[2].messages[1].content).toBe(OMITTED_NOTE)
  expect(r.messages.filter((m) => m.role === 'tool').length).toBe(2)
})
test('an image part counts as one image, not as its base64 characters (ADR-141)', () => {
  const m: Msg = {
    role: 'user',
    content: [
      { type: 'text', text: 'x'.repeat(400) },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(200_000)}` } },
    ],
  }
  expect(estimateTokens(m)).toBe(100 + IMAGE_TOKENS)
  // A budget that fits the image message keeps it whole: the bytes are never what fills the window.
  const out = fitToBudget([{ role: 'user', content: 'go' } as Msg, m], 2000)
  expect(out).toHaveLength(2)
  expect(Array.isArray(out[1].content)).toBe(true)
})

test('fitToBudget cuts an oversized last tool result and keeps its tool_call_id', () => {
  const huge = 'x'.repeat(4000)
  const msgs = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] } as Msg,
    { role: 'tool', content: huge, tool_call_id: 'c1' },
  ] as Msg[]
  const out = fitToBudget(msgs, 300)
  expect(out.reduce((n, m) => n + Math.ceil(String(m.content).length / 4), 0)).toBeLessThanOrEqual(300)
  expect(out[2].tool_call_id).toBe('c1')
  expect(String(out[2].content).length).toBeLessThan(huge.length)
})
