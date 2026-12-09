import { expect, test } from 'bun:test'
import { addFiles, withFiles, MESSAGE_LIMIT } from './attach'
import { LOGOS } from './logos'
import { dequeue, drain, enqueue, hold, isWaiting, putBack, release, takeNow, wouldQueue, type Queues } from './queue'
import { matchOffsets } from './match'
import { buildRows, companyOf, liveMessage, modelCommand, providerFor, searchRows, FREE, KEYED, LOCAL } from './models'

const providers = [
  { id: 'flisk', label: 'Flisk inference' },
  { id: 'opencode-go', label: 'OpenCode Go', hasKey: false },
  { id: 'claude-local', label: 'Claude (this computer)', agent: true, hasKey: true, models: ['sonnet', 'opus'] },
]
const entry = (provider: string, providerName: string, model: string, name: string, free = false) => ({ id: model || provider, name, provider, providerName, price: free ? 'free' : '$', free, model })
const catalog = [
  entry('anthropic', 'Anthropic', 'claude-opus-5-5', 'Claude Opus 5.5'),
  entry('flisk', 'Flisk', 'flisk-wolf-chat', 'Flisk Wolf', true),
  entry('bedrock', 'Amazon', 'amazon.ergo-1.0', 'Amazon Ergo'),
  entry('opencode', 'OpenCode', 'deepseek-v4.1-flash', 'DeepSeek V4.1 Flash (OpenCode Zen)'),
  entry('openrouter', 'OpenRouter', '', 'OpenRouter'),
]
const rows = buildRows(providers, catalog)
const labels = (q: string) => searchRows(rows, q).map((r) => r.label)
const labelsOf = (list: typeof rows, q: string) => searchRows(list, q).map((r) => r.label)

test('logins on this computer come first, then free models, then the ones that need a key', () => {
  expect([...new Set(rows.map((r) => r.group))]).toEqual([LOCAL, FREE, KEYED])
  expect(rows[0]).toMatchObject({ id: 'claude-local/sonnet', label: 'Claude Sonnet', kind: 'local', company: 'anthropic' })
  expect(rows.at(-1)).toMatchObject({ id: 'add/opencode-go', kind: 'settings' })
  expect(rows.find((r) => r.company === 'deepseek')?.label).toBe('DeepSeek V4.1 Flash')
})

test('search matches company names as well as model names, word by word', () => {
  expect(labels('anthropic')).toEqual(['Claude Sonnet', 'Claude Opus', 'Claude Opus 5.5'])
  expect(labels('Anthropic opus')).toEqual(['Claude Opus', 'Claude Opus 5.5'])
  expect(labels('aws')).toEqual(['Amazon Ergo'])
  expect(labels('zen')).toContain('DeepSeek V4.1 Flash')
  expect(labels('nothing-like-this')).toEqual([])
})

test('every row, and every provider in the rail, has a company logo', () => {
  const oc = buildRows([{ id: 'opencode-go', label: 'OpenCode Go', hasKey: true }], [], { 'opencode-go': ['glm-5.2', 'kimi-k3', 'qwen3.7-max', 'minimax-m3', 'vendor/unknown-1'] })
  const nexus = buildRows([{ id: 'nexus', label: 'Nexus (Fireworks)', hasKey: true }], [], { nexus: ['auto'] })
  for (const r of [...rows, ...oc, ...nexus]) {
    expect(LOGOS[r.company]).toBeDefined()
    if (r.kind !== 'local') expect(LOGOS[companyOf('', r.provider)]).toBeDefined()
  }
})

test('Nexus lists Fireworks models once its key is saved, and asks for the key before that', () => {
  const withKey = buildRows([{ id: 'nexus', label: 'Nexus (Fireworks)', hasKey: true }], [], { nexus: ['auto', 'accounts/fireworks/models/auto', 'accounts/fireworks/models/llama-v3p3-70b-instruct'] })
  expect(withKey.map((r) => r.id)).toEqual(['nexus/auto', 'nexus/accounts/fireworks/models/llama-v3p3-70b-instruct'])
  expect(withKey[0]).toMatchObject({ provider: 'nexus', group: 'Nexus (Fireworks)', kind: 'use', company: 'nexus' })
  expect(labelsOf(withKey, 'fireworks')).toHaveLength(2)
  expect(withKey.find((r) => r.label.includes('llama'))).toMatchObject({ label: 'llama-v3p3-70b-instruct', company: 'meta', model: 'accounts/fireworks/models/llama-v3p3-70b-instruct' })
  const noKey = buildRows([{ id: 'nexus', label: 'Nexus (Fireworks)', hasKey: false }], [])
  expect(noKey).toEqual([expect.objectContaining({ id: 'add/nexus', kind: 'settings', company: 'nexus' })])
})

test('/model is a command only as the whole message', () => {
  expect(modelCommand('  /model  ')).toEqual({ target: '' })
  expect(modelCommand('/model nexus')).toEqual({ target: 'nexus' })
  expect(modelCommand('/MODEL Fireworks')).toEqual({ target: 'Fireworks' })
  expect(modelCommand('/modelling')).toBeNull()
  expect(modelCommand('please /model nexus')).toBeNull()
})

test('a provider is found by its id or by a word of its label', () => {
  const list = [
    { id: 'flisk', label: 'Flisk inference' },
    { id: 'nexus', label: 'Nexus (Fireworks)' },
    { id: 'opencode-go', label: 'OpenCode Go' },
  ]
  expect(providerFor(list, 'nexus')?.id).toBe('nexus')
  expect(providerFor(list, 'Fireworks')?.id).toBe('nexus')
  expect(providerFor(list, 'opencode')?.id).toBe('opencode-go')
  expect(providerFor(list, 'inference')?.id).toBe('flisk')
  expect(providerFor(list, 'claude')).toBeNull()
  expect(providerFor(list, '')).toBeNull()
})

test('attached text files travel inside the message', async () => {
  const { files, refused } = await addFiles([], [new File(['a ``` b'], 'a.md')])
  expect(refused).toEqual([])
  expect(withFiles(' look ', files)).toBe('look\n\nAttached file: a.md\n````\na ``` b\n````')
})

test('binary and oversized files are refused, and secrets are masked', async () => {
  const got = await addFiles([], [new File(['\0'], 'a.png'), new File(['x'.repeat(MESSAGE_LIMIT)], 'big.txt'), new File(['DB_PASSWORD=hunter2hunter2'], '.env')])
  expect(got.refused).toHaveLength(2)
  expect(got.files).toEqual([{ name: '.env', text: 'DB_PASSWORD=[redacted]' }])
})

// 'a' was submitted before 'b', and so on: the key says so.
const said = (words: string) => ({ key: words.charCodeAt(0), words, names: [], content: words })
const keys = (q: Queues, id: string) => q[id]?.items.map((m) => m.words)
const two = enqueue(enqueue({}, 't', said('a')), 't', said('b'))
const idle = { id: 't', ended: 'ok' }

test('a queued message goes after a turn that ended well, oldest first and only once', () => {
  expect(wouldQueue({}, 't', false)).toBe(false)
  expect(wouldQueue({}, 't', true)).toBe(true)
  // The turn just ended and 'a' has not left yet: a new message does not jump ahead of it.
  expect(wouldQueue(two, 't', false)).toBe(true)
  // Working, waiting for approval (still working), being stopped, in flight from here, or not listed: nothing leaves.
  for (const task of [{ ...idle, working: true }, { ...idle, canStop: true }]) expect(drain(two, [task], new Set())).toEqual({ queues: two, send: [] })
  expect(drain(two, [idle], new Set(['t'])).send).toEqual([])
  expect(drain(two, [], new Set())).toEqual({ queues: two, send: [] })
  const first = drain(two, [idle], new Set())
  expect(first.send).toEqual([{ id: 't', item: said('a') }])
  expect(keys(first.queues, 't')).toEqual(['b'])
  const last = drain(first.queues, [idle], new Set())
  expect(last.send.map((s) => s.item.words)).toEqual(['b'])
  expect(last.queues).toEqual({})
  // Every task has its own queue, the one on screen or not.
  const both = enqueue(two, 'u', said('c'))
  expect(drain(both, [idle, { id: 'u', ended: 'ok' }], new Set()).send.map((s) => s.item.words)).toEqual(['a', 'c'])
})

test('after Stop or a turn that did not finish the queue waits for the person', () => {
  for (const task of [{ id: 't', ended: 'halted' }, { id: 't' }, { ...idle, archived: true }]) {
    const got = drain(two, [task], new Set())
    expect(got.send).toEqual([])
    expect(got.queues.t).toEqual({ items: two.t!.items, held: true })
  }
  const held = hold(two, 't')
  expect(drain(held, [idle], new Set()).send).toEqual([])
  expect(isWaiting(held)).toBe(false)
  expect(isWaiting(two)).toBe(true)
  // A message typed now goes straight out; while a turn runs it joins the paused queue, which stays paused.
  expect(wouldQueue(held, 't', false)).toBe(false)
  expect(enqueue(held, 't', said('c')).t!.held).toBe(true)
  const [rest, item] = release(held, 't')
  expect(item).toEqual(said('a'))
  expect(rest.t).toEqual({ items: [said('b')], held: false })
  expect(release({}, 't')).toEqual([{}, undefined])
})

test('a message that did not get through goes back in front, and removing the last one forgets the pause', () => {
  const [rest, item] = release(two, 't')
  expect(keys(putBack(rest, 't', item!, false), 't')).toEqual(['a', 'b'])
  expect(putBack({}, 't', item!, true).t!.held).toBe(true)
  expect(putBack(hold(rest, 't'), 't', item!, false).t!.held).toBe(true)
  expect(keys(dequeue(two, 't', said('a').key), 't')).toEqual(['b'])
  expect(dequeue(dequeue(hold(two, 't'), 't', said('a').key), 't', said('b').key)).toEqual({})
  expect(dequeue({}, 't', said('a').key)).toEqual({})
  expect(hold({}, 't')).toEqual({})
})

test('a message refused as busy keeps its place ahead of what was typed after it', () => {
  // 'b' was typed while 'a' was still on its way, and 'a' came back refused.
  const behind = enqueue({}, 't', said('b'))
  expect(keys(putBack(behind, 't', said('a'), false), 't')).toEqual(['a', 'b'])
  // A paused queue already held an older one: the order stays the order of typing, and it stays paused.
  const paused = enqueue(hold(enqueue({}, 't', said('a')), 't'), 't', said('c'))
  const got = putBack(paused, 't', said('b'), false)
  expect(keys(got, 't')).toEqual(['a', 'b', 'c'])
  expect(got.t!.held).toBe(true)
})

// The page and the Mac app agree on one name. WKWebView shows no leave-page prompt, so without it Cmd-R drops the queue.
test('the Mac app is told while messages wait, and asks before it drops them', async () => {
  const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text()
  const [page, app] = await Promise.all([read('./agent.ts'), read('../../mac/FliskCode.swift')])
  expect(page).toContain('messageHandlers?.unsent')
  expect(page).toContain('nativeUnsent?.postMessage(unsent)')
  expect(app).toContain('userContentController.add(self, name: "unsent")')
  for (const action of ['Quit', 'Restart', 'Choose Folder', 'Reload']) expect(app).toContain(`mayDropQueue("${action}")`)
})

test('takeNow takes the chosen queued message and holds the rest', () => {
  const m = (key: number) => ({ key, words: `m${key}`, names: [], content: `m${key}` })
  const q = enqueue(enqueue(enqueue({}, 't', m(1)), 't', m(2)), 't', m(3))
  const [next, item] = takeNow(q, 't', 2)
  expect(item?.key).toBe(2)
  expect(next.t?.items.map((x) => x.key)).toEqual([1, 3])
  expect(next.t?.held).toBe(true)
  expect(takeNow(q, 't', 9)).toEqual([q, undefined])
})

test('matchOffsets finds every match, ignoring case, without overlap', () => {
  expect(matchOffsets('Foo foo FOO', 'foo')).toEqual([0, 4, 8])
  expect(matchOffsets('aaaa', 'aa')).toEqual([0, 2])
  expect(matchOffsets('abc', '')).toEqual([])
})
test('liveMessage: errors and waiting approvals are urgent, a running turn is polite', () => {
  expect(liveMessage({ running: true, title: 'Fix' })).toEqual({ text: 'Working on Fix', urgent: false })
  expect(liveMessage({ running: false })).toEqual({ text: '', urgent: false })
  expect(liveMessage({ running: true, notice: 'Boom' })).toEqual({ text: 'Boom', urgent: true })
  expect(liveMessage({ waiting: 'Run ls' }).urgent).toBe(true)
  expect(liveMessage({ waiting: 'Run ls', notice: 'Boom' }).text).toBe('Boom')
})
