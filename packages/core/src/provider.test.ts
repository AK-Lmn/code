import { expect, test } from 'bun:test'
import { mkdtempSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chat, chatStream, DEFAULT_MAX_TOKENS, InferenceError, MAX_TOKENS_CAP } from './provider'
import { checkResponseModel } from './policy'
import { loadKey, redact, saveKey } from './keystore'

const fake = (status: number, json: unknown, seen?: { body?: any; auth?: string }) =>
  (async (_u: any, init: any) => {
    if (seen) { seen.body = JSON.parse(init.body); seen.auth = init.headers.authorization }
    return new Response(JSON.stringify(json), { status })
  }) as unknown as typeof fetch

test('parses text and tool calls, caps max_tokens', async () => {
  const seen: any = {}
  const r = await chat({
    baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [{ role: 'user', content: 'hi' }], maxTokens: 99999,
    tools: [{ name: 'read_file', description: 'd', parameters: {} }],
    fetch: fake(200, { model: 'm2', choices: [{ message: { content: 'ok', tool_calls: [{ id: 'c1', function: { name: 'read_file', arguments: '{"path":"a"}' } }] } }] }, seen),
  })
  expect(r.toolCalls).toEqual([{ id: 'c1', name: 'read_file', args: { path: 'a' } }])
  expect(r.model).toBe('m2')
  expect(seen.body.max_tokens).toBe(MAX_TOKENS_CAP)
  expect(seen.auth).toBe('Bearer k-12345678')
})
test('bad tool-call JSON becomes empty args; errors never echo the body', async () => {
  const r = await chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], fetch: fake(200, { choices: [{ message: { tool_calls: [{ id: '1', function: { name: 'a', arguments: '{bad' } }] } }] }) })
  expect(r.toolCalls[0].args).toEqual({})
  await expect(chat({ baseUrl: 'https://x', key: 'secret-key-1', model: 'm', messages: [], fetch: fake(401, { error: 'secret-key-1' }) })).rejects.toThrow('inference 401')
})
test('keystore writes 0600, loads, rejects loose perms and bad format', () => {
  const p = join(mkdtempSync(join(tmpdir(), 'fc-')), 'sub', 'key')
  expect(loadKey(p)).toBeNull()
  saveKey(p, 'fi-abcdef12345')
  expect(statSync(p).mode & 0o777).toBe(0o600)
  expect(loadKey(p)).toBe('fi-abcdef12345')
  expect(() => saveKey(p, 'bad key!')).toThrow()
  expect(redact('token fi-abcdef12345 here', 'fi-abcdef12345')).not.toContain('abcdef')
  expect(readFileSync(p, 'utf8')).toBe('fi-abcdef12345')
})
test('sends redirect:error and a timeout signal; aborts a hung request', async () => {
  let init: any
  const seen =(async (_u: any, i: any) => { init = i; return new Response('{"choices":[{"message":{}}]}', { status: 200 }) }) as unknown as typeof fetch
  await chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], fetch: seen })
  expect(init.redirect).toBe('error')
  expect(init.signal).toBeInstanceOf(AbortSignal)
  const hung = (async (_u: any, i: any) => new Promise((_, rej) => i.signal.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch
  await expect(chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], timeoutMs: 5, fetch: hung })).rejects.toThrow()
})
test('max_tokens has a floor of 1', async () => {
  const seen: any = {}
  await chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], maxTokens: 0, fetch: fake(200, { choices: [{ message: {} }] }, seen) })
  expect(seen.body.max_tokens).toBe(1)
  await chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], maxTokens: -5, fetch: fake(200, { choices: [{ message: {} }] }, seen) })
  expect(seen.body.max_tokens).toBe(1)
})
test('rejects tool calls when finish_reason is length, keeps text-only truncation', async () => {
  const tc = [{ id: '1', function: { name: 'a', arguments: '{"x":1' } }]
  await expect(chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], fetch: fake(200, { choices: [{ finish_reason: 'length', message: { tool_calls: tc } }] }) })).rejects.toThrow('truncated')
  const r = await chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], fetch: fake(200, { choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }) })
  expect(r.text).toBe('partial')
  expect(r.toolCalls).toEqual([])
})
test('rejects non-object tool args', async () => {
  for (const a of ['[1,2]', '"str"', '3', 'null']) {
    await expect(chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [], fetch: fake(200, { choices: [{ message: { tool_calls: [{ id: '1', function: { name: 'a', arguments: a } }] } }] }) })).rejects.toThrow('not an object')
  }
})
test('a reply that omits its model is not reported as the requested model', async () => {
  const r = await chat({ baseUrl: 'https://x', key: 'k-12345678', model: 'flisk-wolf-chat', messages: [], fetch: fake(200, { choices: [{ message: { content: 'hi' } }] }) })
  expect(r.model).not.toBe('flisk-wolf-chat')
  expect(checkResponseModel('flisk-wolf-chat', r.model).ok).toBe(false)
})
const base = { baseUrl: 'https://x', key: 'k-12345678', model: 'm', messages: [] as never[], random: () => 0, sleep: async (_ms: number) => {} }
const sequence = (...replies: [number, unknown][]) => {
  const calls = { n: 0 }
  const f = (async () => { const [s, j] = replies[Math.min(calls.n++, replies.length - 1)]; return new Response(JSON.stringify(j), { status: s }) }) as unknown as typeof fetch
  return { f, calls }
}
test('caps are 8192 and the default is 4096', async () => {
  expect(MAX_TOKENS_CAP).toBe(8192)
  expect(DEFAULT_MAX_TOKENS).toBe(4096)
  const seen: any = {}
  await chat({ ...base, fetch: fake(200, { choices: [{ message: {} }] }, seen) })
  expect(seen.body.max_tokens).toBe(4096)
})
test('retries 429 and 5xx with jittered exponential backoff, then succeeds', async () => {
  const waits: number[] = []
  const s = sequence([429, {}], [503, {}], [200, { choices: [{ message: { content: 'done' } }] }])
  const r = await chat({ ...base, fetch: s.f, sleep: async (ms) => { waits.push(ms) } })
  expect(r.text).toBe('done')
  expect(s.calls.n).toBe(3)
  expect(waits).toEqual([125, 250]) // random() = 0 gives the lower jitter bound
})
test('typed errors: retryable kinds use 3 attempts, auth and other 4xx fail at once, no key in messages', async () => {
  for (const [status, kind, calls] of [[429, 'rate-limit', 3], [503, 'server', 3], [400, 'client', 1], [403, 'auth', 1]] as const) {
    const s = sequence([status, { error: 'k-12345678' }])
    const e = await chat({ ...base, fetch: s.f }).catch((x) => x)
    expect(e).toBeInstanceOf(InferenceError)
    expect(e.kind).toBe(kind)
    expect(e.status).toBe(status)
    expect(e.message).not.toContain('k-12345678')
    expect(s.calls.n).toBe(calls)
  }
})
test('network errors retry, then surface as a typed error without the key', async () => {
  let n = 0
  const f = (async () => { n++; throw new Error('connect to k-12345678 failed') }) as unknown as typeof fetch
  const e = await chat({ ...base, fetch: f }).catch((x) => x)
  expect(e.kind).toBe('network')
  expect(e.message).not.toContain('k-12345678')
  expect(n).toBe(3)
})
test('chatStream yields text deltas across split chunks and stops at [DONE]', async () => {
  const sse = 'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\ndata: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\ndata: {"choices":[{"delta":{"content":"no"}}]}\n'
  const seen: any = {}
  const f = (async (_u: any, init: any) => {
    seen.body = JSON.parse(init.body)
    const body = new ReadableStream({ start(c) { for (const ch of sse) c.enqueue(new TextEncoder().encode(ch)); c.close() } })
    return new Response(body, { status: 200 })
  }) as unknown as typeof fetch
  const out: string[] = []
  for await (const d of chatStream({ ...base, fetch: f })) out.push(d)
  expect(out.join('')).toBe('Hello')
  expect(seen.body.stream).toBe(true)
})
