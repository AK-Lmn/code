import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listModels, loadSettings, saveSettings, validateSettings } from './provider-settings'

const current = { baseUrl: 'https://inference.flisk.si', model: 'flisk-wolf-chat' }

describe('validateSettings', () => {
  test('keeps the current value for a missing field', () => {
    expect(validateSettings({ model: 'm2' }, current)).toEqual({ ok: true, value: { baseUrl: current.baseUrl, model: 'm2' } })
  })
  test('refuses plain http to a remote host and credentials in the URL', () => {
    expect(validateSettings({ baseUrl: 'http://example.com' }, current).ok).toBe(false)
    expect(validateSettings({ baseUrl: 'https://user:pw@example.com' }, current).ok).toBe(false)
  })
  test('accepts https and loopback http', () => {
    expect(validateSettings({ baseUrl: 'https://opencode.ai/zen/go/' }, current)).toEqual({ ok: true, value: { baseUrl: 'https://opencode.ai/zen/go', model: current.model } })
    expect(validateSettings({ baseUrl: 'http://127.0.0.1:8080' }, current).ok).toBe(true)
  })
  test('refuses a model id with spaces or quotes', () => {
    expect(validateSettings({ model: 'a b' }, current).ok).toBe(false)
    expect(validateSettings({ model: '"x"' }, current).ok).toBe(false)
  })
})

describe('settings file', () => {
  test('round-trips and falls back when the file is missing or bad', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-'))
    const path = join(dir, 'provider.json')
    expect(loadSettings(path, current)).toEqual(current)
    saveSettings(path, { baseUrl: 'https://opencode.ai/zen/go', model: 'big-model' })
    expect(loadSettings(path, current)).toEqual({ baseUrl: 'https://opencode.ai/zen/go', model: 'big-model' })
    expect(statSync(path).mode & 0o077).toBe(0)
    expect(readFileSync(path, 'utf8')).not.toContain('key')
  })
})

describe('listModels', () => {
  test('returns ids, sends the key only as a bearer header, and refuses redirects', async () => {
    let sent: any = null
    const f = (async (url: string, init: any) => {
      sent = { url, init }
      return Response.json({ data: [{ id: 'a' }, { id: 'b c' }, { id: 'z' }] })
    }) as unknown as typeof fetch
    expect(await listModels('https://opencode.ai/zen/go', 'sk-test-123456', f)).toEqual(['a', 'z'])
    expect(sent.url).toBe('https://opencode.ai/zen/go/v1/models')
    expect(sent.init.headers.authorization).toBe('Bearer sk-test-123456')
    expect(sent.init.redirect).toBe('error')
  })
  test('a provider error throws without the key', async () => {
    const f = (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch
    await expect(listModels('https://x.example', 'sk-test-123456', f)).rejects.toThrow('provider answered 401')
  })
})
