import { expect, test } from 'bun:test'
import { addFiles, withFiles, MESSAGE_LIMIT } from './attach'
import { LOGOS } from './logos'
import { buildRows, companyOf, searchRows, FREE, KEYED, LOCAL } from './models'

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
const rows = buildRows(providers, catalog, [])
const labels = (q: string) => searchRows(rows, q).map((r) => r.label)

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
  const oc = buildRows([{ id: 'opencode-go', label: 'OpenCode Go', hasKey: true }], [], ['glm-5.2', 'kimi-k3', 'qwen3.7-max', 'minimax-m3', 'vendor/unknown-1'])
  for (const r of [...rows, ...oc]) {
    expect(LOGOS[r.company]).toBeDefined()
    if (r.kind !== 'local') expect(LOGOS[companyOf('', r.provider)]).toBeDefined()
  }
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
