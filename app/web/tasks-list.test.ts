import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { isoOrEmpty, renderTasks } from './panels.js'
import { ageLabel, buildTaskList } from './tasks-list.js'

// Fake DOM for renderTasks: panels.js reads the global document through dom.js and builds nodes with instanceof Node.
class FakeNode {
  tag: string
  text: string | null
  attrs = new Map<string, string>()
  className = ''
  children: FakeNode[] = []
  textContent = ''
  constructor(tag: string, text: string | null = null) {
    this.tag = tag
    this.text = text
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v)
  }
  append(...nodes: FakeNode[]) {
    this.children.push(...nodes)
  }
  replaceChildren(...nodes: FakeNode[]) {
    this.children = [...nodes]
  }
  addEventListener() {}
}

const textOf = (n: FakeNode): string => n.text ?? n.children.map(textOf).join('')
const findAll = (n: FakeNode, tag: string, out: FakeNode[] = []): FakeNode[] => {
  if (n.tag === tag) out.push(n)
  n.children.forEach((c) => findAll(c, tag, out))
  return out
}

const g = globalThis as Record<string, unknown>
const saved = { document: g.document, Node: g.Node }
const nodes = new Map<string, FakeNode>()

beforeAll(() => {
  g.Node = FakeNode
  g.document = {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (s: string) => new FakeNode('#text', s),
    getElementById: (id: string) => nodes.get(id) ?? null,
  }
})

afterAll(() => {
  g.document = saved.document
  g.Node = saved.Node
  nodes.clear()
})

function mount() {
  nodes.clear()
  nodes.set('task-list', new FakeNode('ul'))
  nodes.set('sidebar-status', new FakeNode('p'))
  return nodes
}

const ms = (agoMs: number) => Date.now() - agoMs
const row = (id: string, title: string, agoMs: number) => ({ id, title, state: 'idle', goal: null, updatedAt: ms(agoMs) })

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

test('isoOrEmpty turns epoch milliseconds into ISO text and returns empty for unknown times', () => {
  expect(isoOrEmpty(NOW)).toBe('2026-12-02T12:00:00.000Z')
  expect(isoOrEmpty(0)).toBe('')
  expect(isoOrEmpty(undefined)).toBe('')
  expect(isoOrEmpty('nope')).toBe('')
  expect(isoOrEmpty(8.64e15 + 1)).toBe('')
})

test('renderTasks shows pinned rows first with a Pinned marker and age labels', () => {
  const box = mount()
  renderTasks(
    [row('aaaaaaaaaaaaaaaa', 'old', 2 * DAY), row('bbbbbbbbbbbbbbbb', 'recent', 5 * MIN), row('cccccccccccccccc', 'pinned', 3 * HOUR)],
    'bbbbbbbbbbbbbbbb',
    { cccccccccccccccc: { pinned: true, archived: false } },
  )
  const items = findAll(box.get('task-list')!, 'button')
  expect(items.map((b) => b.attrs.get('data-id'))).toEqual(['cccccccccccccccc', 'bbbbbbbbbbbbbbbb', 'aaaaaaaaaaaaaaaa'])
  expect(items[0].className).toBe('task-item state-idle pinned')
  expect(items[1].className).toBe('task-item state-idle active')
  expect(items[1].attrs.get('aria-current')).toBe('true')
  expect(textOf(items[0])).toContain('Pinned')
  const ages = findAll(box.get('task-list')!, 'span').filter((s) => s.className === 'task-age muted small')
  expect(ages.map(textOf)).toEqual(['3h', '5m', '2d'])
  expect(box.get('sidebar-status')!.textContent).toBe('')
})

test('renderTasks hides archived rows and reports an empty sidebar', () => {
  const box = mount()
  renderTasks([row('aaaaaaaaaaaaaaaa', 'gone', 0)], null, { aaaaaaaaaaaaaaaa: { pinned: false, archived: true } })
  expect(box.get('task-list')!.children).toHaveLength(0)
  expect(box.get('sidebar-status')!.textContent).toBe('No tasks yet.')
})

test('renderTasks writes titles as text and omits the age when the time is unknown', () => {
  const box = mount()
  const hostile = '<img src=x onerror=alert(1)>'
  renderTasks([{ id: 'aaaaaaaaaaaaaaaa', title: hostile, state: 'idle', goal: null, updatedAt: 0 }], null)
  const list = box.get('task-list')!
  expect(findAll(list, 'img')).toHaveLength(0)
  expect(textOf(findAll(list, 'span').find((s) => s.className === 'task-title')!)).toBe(hostile)
  expect(findAll(list, 'span').some((s) => s.className === 'task-age muted small')).toBe(false)
})

test('panels.js renderTasks source never builds HTML strings', () => {
  const src = readFileSync(new URL('./panels.js', import.meta.url), 'utf8')
  expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/)
})
