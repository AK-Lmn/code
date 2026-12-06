// The approval page script against a minimal fake DOM: what is approved must stay readable (ADR-105).
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

class Node {
  children: Node[] = []
  parent: Node | null = null
  className = ''
  textContent = ''
  disabled = false
  type = ''
  constructor(readonly tag: string) {}
  append(...nodes: Node[]) {
    for (const n of nodes) {
      n.parent = this
      this.children.push(n)
    }
  }
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }
  replaceChildren(...nodes: Node[]) {
    this.children = []
    this.append(...nodes)
  }
  addEventListener() {}
}

const list = new Node('div')
const status = new Node('p')
let waiting: unknown[] = []
let tick: () => Promise<void> = async () => {}
const g = globalThis as any
const saved = { location: g.location, history: g.history, document: g.document, fetch: g.fetch, setInterval: g.setInterval }
afterAll(() => Object.assign(g, saved))

const card = (approvalId: string, args: Record<string, unknown>) => ({ approvalId, payloadSha256: 'x', payload: { tool: 'Bash', args } })
const all = (n: Node, tag: string): Node[] => [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => all(c, tag))]
const text = (n: Node): string => [n.textContent, ...n.children.map(text)].join('\n')

describe('approval page', () => {
  test('keeps the cards on screen, spells out hidden characters and folds blank runs', async () => {
    waiting = [card('a', { command: `bun test${'\n'.repeat(60)}echo second ‮gnp.exe`, cwd: '/proj' })]
    Object.assign(g, {
      location: { hash: '#s', pathname: '/' },
      history: { replaceState() {} },
      document: { getElementById: (id: string) => (id === 'list' ? list : status), createElement: (tag: string) => new Node(tag) },
      fetch: async () => ({ ok: true, json: async () => ({ approvals: waiting }) }),
      setInterval: (fn: () => Promise<void>) => ((tick = fn), 0),
    })
    // @ts-ignore a page script, imported for its side effects
    await import('./approvals.js')
    await Bun.sleep(0)

    const [first] = list.children
    expect(all(first, 'pre')[0].textContent).toBe('bun test\n[59 blank lines]\necho second [U+202E]gnp.exe')
    expect(text(first)).toContain('command (61 lines)')
    expect(text(first)).toContain('1 invisible or control characters')
    expect(text(first)).toContain('read to the end')

    // A refresh with the same card, and one more, must not rebuild it: its scroll position and selection survive.
    waiting = [...waiting, card('b', { command: 'ls' })]
    await tick()
    expect(list.children.length).toBe(2)
    expect(list.children[0]).toBe(first)
    waiting = [waiting[1]]
    await tick()
    expect(list.children.length).toBe(1)
    expect(text(list.children[0])).toContain('ls')
  })

  test('no argument box is height-limited, so the buttons come after everything', () => {
    expect(readFileSync(new URL('./approvals.css', import.meta.url), 'utf8')).not.toMatch(/max-height|overflow:\s*(auto|hidden|scroll)/)
  })
})
