import { expect, test } from 'bun:test'
import { gate } from './gate'
import { childEnv } from './env'

test('plan mode denies writes and shell', () => {
  expect(gate('write', 'plan')).toBe('deny')
  expect(gate('shell', 'plan')).toBe('deny')
  expect(gate('read', 'plan')).toBe('auto')
})
test('ask mode cards writes and shell, even when tainted', () => {
  expect(gate('write', 'ask', true)).toBe('card')
  expect(gate('shell', 'ask')).toBe('card')
})
test('child env drops HOME and secrets', () => {
  const e = childEnv({ PATH: '/bin', HOME: '/h', FLISK_KEY: 'x' })
  expect(e).toEqual({ PATH: '/bin' })
})
