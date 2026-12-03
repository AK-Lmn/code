import { expect, test } from 'bun:test'
import { DEFAULT_TOKEN_BUDGET, fitToBudget } from './loop'

// flisk-inference answers 413 above 64 KB. A turn that read one big file must still fit.
test('default budget keeps a request with an 81 KB tool result under 64 KB', () => {
  const big = 'x'.repeat(81_000)
  const msgs = [
    { role: 'system' as const, content: 's'.repeat(746) },
    { role: 'user' as const, content: 'Explain the structure of this project' },
    { role: 'assistant' as const, content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool' as const, content: big, tool_call_id: 'c1' },
  ]
  const out = fitToBudget(msgs as never, DEFAULT_TOKEN_BUDGET)
  expect(JSON.stringify({ messages: out }).length).toBeLessThan(64 * 1024)
})
