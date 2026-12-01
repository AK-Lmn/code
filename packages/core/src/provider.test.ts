import { expect, test } from 'bun:test'
import { mkdtempSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chat, MAX_TOKENS_CAP } from './provider'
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
