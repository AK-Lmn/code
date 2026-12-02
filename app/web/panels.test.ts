import { beforeEach, describe, expect, test } from 'bun:test'
import { renderTasks, renderTranscript } from './panels.js'

// A minimal DOM stand-in: enough for el(), $() and renderTasks(). Removing the focused node moves focus to body,
// as a browser does, so the focus bugs show up here the same way they do on screen.
class FakeNode {
  parentNode: FakeElement | null = null

  replaceWith(node: FakeNode) {
    const parent = this.parentNode
    if (!parent) return
    parent.children[parent.children.indexOf(this)] = node
    node.parentNode = parent
    this.parentNode = null
  }
}

class FakeText extends FakeNode {
  constructor(public data: string) {
    super()
  }
}

class FakeElement extends FakeNode {
  children: FakeNode[] = []
  attrs = new Map<string, string>()
  className = ''
  textContent = ''

  constructor(public tagName: string) {
    super()
  }

  setAttribute(name: string, value: string) {
    this.attrs.set(name, value)
  }

  getAttribute(name: string) {
    return this.attrs.get(name) ?? null
  }

  append(...nodes: FakeNode[]) {
    for (const node of nodes) {
      node.parentNode = this
      this.children.push(node)
    }
  }

  replaceChildren(...nodes: FakeNode[]) {
    const doc = fakeDocument()
    for (const old of this.children) {
      old.parentNode = null
      if (doc.activeElement && isWithin(doc.activeElement, old)) doc.activeElement = doc.body
    }
    this.children = []
    this.append(...nodes)
  }

  // Supports the one selector the renderers use: tag[attribute], e.g. button[data-id].
  querySelectorAll(selector: string): FakeElement[] {
    const m = selector.match(/^(\w+)\[([\w-]+)\]$/)
    const out: FakeElement[] = []
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (!(child instanceof FakeElement)) continue
        if (m && child.tagName === m[1] && child.attrs.has(m[2])) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }

  contains(node: FakeNode | null): boolean {
    for (let cur: FakeNode | null = node; cur; cur = cur.parentNode) if (cur === this) return true
    return false
  }

  focus() {
    fakeDocument().activeElement = this
  }
}

function isWithin(node: FakeNode, ancestor: FakeNode): boolean {
  for (let cur: FakeNode | null = node; cur; cur = cur.parentNode) if (cur === ancestor) return true
  return false
}

function fakeDocument() {
  return (globalThis as unknown as { document: FakeDocument }).document
}

interface FakeDocument {
  body: FakeElement
  activeElement: FakeElement
  elements: Map<string, FakeElement>
  getElementById(id: string): FakeElement | null
  createElement(tag: string): FakeElement
  createElementNS(ns: string, tag: string): FakeElement
  createTextNode(text: string): FakeText
}

function makeDocument(): FakeDocument {
  const body = new FakeElement('body')
  const doc: FakeDocument = {
    body,
    activeElement: body,
    elements: new Map(),
    getElementById(id) {
      return this.elements.get(id) ?? null
    },
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    createTextNode: (text) => new FakeText(text),
  }
  doc.elements.set('task-list', new FakeElement('ul'))
  doc.elements.set('sidebar-status', new FakeElement('p'))
  doc.elements.set('transcript', new FakeElement('div'))
  return doc
}

;(globalThis as unknown as { Node: unknown }).Node = FakeNode

function textOf(node: FakeNode): string {
  if (node instanceof FakeText) return node.data
  return (node as FakeElement).children.map(textOf).join('')
}

// Each task row is an li whose first child is the task button.
// Rows sit under project groups now (li > ul > li > button), so collect the buttons from the whole list.
function taskButtons(doc: FakeDocument): FakeElement[] {
  return doc.elements.get('task-list')!.querySelectorAll('button[data-id]')
}

const tasks = [
  { id: 'a', title: 'First task', state: 'idle', updatedAt: 1 },
  { id: 'b', title: 'Second task', state: 'idle', updatedAt: 2 },
]

let doc: FakeDocument
beforeEach(() => {
  doc = makeDocument()
  ;(globalThis as unknown as { document: FakeDocument }).document = doc
})

describe('renderTasks keyboard focus', () => {
  test('keeps focus on the same task button when the list re-renders with the same tasks', () => {
    renderTasks(tasks, null)
    const button = taskButtons(doc).find((b) => b.getAttribute('data-id') === 'b')!
    button.focus()

    renderTasks(tasks, null)

    expect(doc.activeElement).not.toBe(doc.body)
    expect(doc.activeElement.getAttribute('data-id')).toBe('b')
    expect(doc.elements.get('task-list')!.contains(doc.activeElement)).toBe(true)
  })

  test('does not rebuild the rows when nothing they show has changed', () => {
    renderTasks(tasks, null)
    const before = taskButtons(doc)

    renderTasks(tasks, null)

    const after = taskButtons(doc)
    expect(after.length).toBe(before.length)
    after.forEach((button, i) => expect(button).toBe(before[i]))
  })

  test('moves focus to the rebuilt button with the same data-id when its title changes', () => {
    renderTasks(tasks, null)
    taskButtons(doc)
      .find((b) => b.getAttribute('data-id') === 'b')!
      .focus()

    renderTasks([tasks[0], { ...tasks[1], title: 'Renamed task' }], null)

    expect(doc.activeElement).not.toBe(doc.body)
    expect(doc.activeElement.getAttribute('data-id')).toBe('b')
    expect(textOf(doc.activeElement)).toContain('Renamed task')
  })

  test('keeps focus on the same task when a new task is added and the list is rebuilt', () => {
    renderTasks(tasks, null)
    taskButtons(doc)
      .find((b) => b.getAttribute('data-id') === 'b')!
      .focus()

    renderTasks([{ id: 'c', title: 'New task', state: 'idle', updatedAt: 3 }, ...tasks], null)

    expect(doc.activeElement).not.toBe(doc.body)
    expect(doc.activeElement.getAttribute('data-id')).toBe('b')
    expect(doc.elements.get('task-list')!.contains(doc.activeElement)).toBe(true)
  })

  test('still shows the empty-state status when there are no tasks', () => {
    renderTasks([], null)
    expect(doc.elements.get('sidebar-status')!.textContent).toBe('No tasks yet.')
  })
})

// #transcript is the aria-live="polite" container. Screen readers announce what is added to it, so a render must
// add only the new row and leave earlier row nodes in place instead of replacing the whole conversation.
describe('renderTranscript live region', () => {
  const transcript = () => doc.elements.get('transcript')!

  test('keeps earlier message nodes when a new message arrives', () => {
    renderTranscript([{ role: 'user', content: 'first live question' }, { role: 'assistant', content: 'first live answer' }], true)
    const before = Array.from(transcript().children)

    renderTranscript(
      [
        { role: 'user', content: 'first live question' },
        { role: 'assistant', content: 'first live answer' },
        { role: 'user', content: 'second live question' },
      ],
      true,
    )

    const after = Array.from(transcript().children)
    expect(after.length).toBe(3)
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(textOf(after[2])).toContain('second live question')
  })

  test('updates a steps group in place when another tool call is added', () => {
    renderTranscript([{ role: 'user', content: 'steps live task' }, { role: 'tool', content: 'step one live' }], true)
    const steps = transcript().children[1]

    renderTranscript(
      [
        { role: 'user', content: 'steps live task' },
        { role: 'tool', content: 'step one live' },
        { role: 'tool', content: 'step two live' },
      ],
      true,
    )

    expect(transcript().children.length).toBe(2)
    expect(transcript().children[1]).toBe(steps)
    expect(textOf(steps)).toContain('step two live')
  })
})
