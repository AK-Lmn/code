import { expect, test } from 'bun:test'
import { ageLabel, buildTaskList } from './tasks-list.js'

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

const task = (id: string, goal: string, updatedAt: string) => ({
  id,
  goal,
  checklist: [],
  createdAt: updatedAt,
  updatedAt,
})

test('ageLabel renders just now, minutes, hours and days from an explicit now', () => {
  expect(ageLabel(ago(0), NOW)).toBe('just now')
  expect(ageLabel(ago(59_999), NOW)).toBe('just now')
  expect(ageLabel(ago(5 * MIN), NOW)).toBe('5m')
  expect(ageLabel(ago(3 * HOUR + 10 * MIN), NOW)).toBe('3h')
  expect(ageLabel(ago(2 * DAY), NOW)).toBe('2d')
  expect(ageLabel(ago(2 * DAY), new Date(NOW))).toBe('2d')
})

test('ageLabel is empty for bad input and treats future times as just now', () => {
  expect(ageLabel('not a date', NOW)).toBe('')
  expect(ageLabel(new Date(NOW + HOUR).toISOString(), NOW)).toBe('just now')
  expect(() => ageLabel(ago(0))).toThrow(TypeError)
})

test('buildTaskList puts pinned first, then most recent, hides archived by default', () => {
  const tasks = [
    task('aaaaaaaaaaaaaaaa', 'old', ago(2 * DAY)),
    task('bbbbbbbbbbbbbbbb', 'recent', ago(MIN)),
    task('cccccccccccccccc', 'pinned old', ago(3 * DAY)),
    task('dddddddddddddddd', 'archived', ago(0)),
  ]
  const flags = {
    cccccccccccccccc: { pinned: true, archived: false },
    dddddddddddddddd: { pinned: false, archived: true },
  }
  const rows = buildTaskList(tasks, flags, { now: NOW })
  expect(rows.map((r) => r.goal)).toEqual(['pinned old', 'recent', 'old'])
  expect(rows[0]).toEqual({
    id: 'cccccccccccccccc',
    goal: 'pinned old',
    pinned: true,
    archived: false,
    updatedAt: ago(3 * DAY),
    age: '3d',
  })
})

test('includeArchived shows archived rows in the same ordering', () => {
  const tasks = [
    task('aaaaaaaaaaaaaaaa', 'live', ago(HOUR)),
    task('bbbbbbbbbbbbbbbb', 'gone', ago(0)),
  ]
  const flags = { bbbbbbbbbbbbbbbb: { pinned: false, archived: true } }
  const rows = buildTaskList(tasks, flags, { now: NOW, includeArchived: true })
  expect(rows.map((r) => [r.goal, r.archived, r.age])).toEqual([
    ['gone', true, 'just now'],
    ['live', false, '1h'],
  ])
})

test('missing flags mean both off, equal times fall back to id order, now is required', () => {
  const same = ago(MIN)
  const tasks = [task('bbbbbbbbbbbbbbbb', 'B', same), task('aaaaaaaaaaaaaaaa', 'A', same)]
  const rows = buildTaskList(tasks, {}, { now: NOW })
  expect(rows.map((r) => r.id)).toEqual(['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'])
  expect(rows.every((r) => !r.pinned && !r.archived)).toBe(true)
  expect(() => buildTaskList(tasks)).toThrow(TypeError)
})

test('an inherited key in flags does not leak a pin', () => {
  const rows = buildTaskList([task('aaaaaaaaaaaaaaaa', 'x', ago(0))], {}, { now: NOW })
  expect(rows[0].pinned).toBe(false)
})
