// Messages submitted while a task is working wait here, per task and only in this page (ADR-142). Pure: every
// function returns the next state and changes nothing. The server still refuses a second turn (409 busy).
import type { PastedImage } from './attach'

// `words` and `names` are what the queue shows; `content`, `images` and `effort` are what is sent.
// `key` counts up as messages are submitted, so it is also their order.
export type Queued = { key: number; words: string; names: readonly string[]; content: string; images?: readonly PastedImage[]; effort?: string }
// A held queue sends nothing until the person says so: after Stop, or a turn that did not finish.
export type TaskQueue = { items: readonly Queued[]; held: boolean }
export type Queues = Readonly<Record<string, TaskQueue>>
// A row of the task list. `ended` is how its last turn ended, once nothing is working on it.
export type TaskNow = { id: string; working?: boolean; canStop?: boolean; archived?: boolean; ended?: string }

// A task with nothing waiting has no entry, so a hold never outlives the messages it was about.
function put(queues: Queues, id: string, items: readonly Queued[], held: boolean): Queues {
  if (items.length) return { ...queues, [id]: { items, held } }
  const { [id]: _gone, ...rest } = queues
  return rest
}

export const enqueue = (queues: Queues, id: string, item: Queued): Queues =>
  put(queues, id, [...(queues[id]?.items ?? []), item], queues[id]?.held ?? false)

/** A message that left and did not get through goes back to its place: ahead of everything submitted after it. */
export function putBack(queues: Queues, id: string, item: Queued, held: boolean): Queues {
  const items = queues[id]?.items ?? []
  const later = items.findIndex((m) => m.key > item.key)
  const at = later < 0 ? items.length : later
  return put(queues, id, [...items.slice(0, at), item, ...items.slice(at)], held || (queues[id]?.held ?? false))
}

export const dequeue = (queues: Queues, id: string, key: number): Queues =>
  queues[id] ? put(queues, id, queues[id].items.filter((m) => m.key !== key), queues[id].held) : queues

export const hold = (queues: Queues, id: string): Queues => (queues[id] && !queues[id].held ? put(queues, id, queues[id].items, true) : queues)

/** The person's "Send next": takes the oldest, and lets the rest follow it. */
export function release(queues: Queues, id: string): [Queues, Queued | undefined] {
  const [first, ...rest] = queues[id]?.items ?? []
  return first ? [put(queues, id, rest, false), first] : [queues, undefined]
}

/** The person's "Send now": takes this one message out and holds the rest, so nothing else follows it by itself. */
export function takeNow(queues: Queues, id: string, key: number): [Queues, Queued | undefined] {
  const item = queues[id]?.items.find((m) => m.key === key)
  return item ? [put(queues, id, queues[id]!.items.filter((m) => m.key !== key), true), item] : [queues, undefined]
}

/** Whether a message submitted now joins the queue. It does not jump ahead of messages that are about to go. */
export const wouldQueue = (queues: Queues, id: string, working: boolean): boolean => working || queues[id]?.held === false

/** Whether any queue is still waiting to send by itself. */
export const isWaiting = (queues: Queues): boolean => Object.values(queues).some((q) => !q.held)

// What to send now, given the task list the server just gave: the oldest message of every task whose turn ended well,
// one per task. What is sent is already gone from the queue, so it cannot be sent twice. `inFlight` holds the tasks
// this page is still waiting on.
export function drain(queues: Queues, tasks: readonly TaskNow[], inFlight: ReadonlySet<string>): { queues: Queues; send: { id: string; item: Queued }[] } {
  let next = queues
  const send: { id: string; item: Queued }[] = []
  for (const [id, { items, held }] of Object.entries(queues)) {
    const task = tasks.find((t) => t.id === id)
    if (held || !task || inFlight.has(id) || task.working || task.canStop) continue
    if (task.ended !== 'ok' || task.archived) next = hold(next, id)
    else {
      send.push({ id, item: items[0]! })
      next = put(next, id, items.slice(1), false)
    }
  }
  return { queues: next, send }
}
