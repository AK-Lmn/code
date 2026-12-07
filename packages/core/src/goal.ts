// Pure goal state machine (no I/O). Every transition returns a new Goal and never mutates its input.
// Invalid transitions and invalid input throw GoalError with a stable `code`.
// The verify command is stored as an argv array only; command.ts validates and runs it.
import { charge, newBudget, type Budget } from './policy'

export type GoalState = 'idle' | 'running' | 'verifying' | 'done' | 'stopped-budget' | 'stopped-user'
export type BudgetUnit = 'steps' | 'tokens'

export type GoalErrorCode =
  | 'invalid-input'
  | 'invalid-transition'
  | 'unknown-item'
  | 'incomplete-checklist'
  | 'budget-exceeded'

export class GoalError extends Error {
  readonly code: GoalErrorCode

  constructor(code: GoalErrorCode, message: string) {
    super(message)
    this.name = 'GoalError'
    this.code = code
  }
}

export interface ChecklistItem {
  readonly id: string
  readonly label: string
  readonly done: boolean
  /** True while Claude's to-do list says this one is in progress. */
  readonly active?: boolean
}

export interface GoalBudget {
  readonly unit: BudgetUnit
  readonly budget: Budget
}

export interface VerifyResult {
  readonly passed: boolean
  readonly detail?: string
}

export interface Goal {
  readonly text: string
  readonly checklist: readonly ChecklistItem[]
  readonly verify: readonly string[] | null
  readonly budget: GoalBudget
  readonly state: GoalState
  readonly lastVerify: VerifyResult | null
}

export interface GoalInput {
  readonly text: string
  readonly checklist?: readonly { readonly id: string; readonly label: string }[]
  readonly verify?: readonly string[]
  readonly budget: { readonly unit: BudgetUnit; readonly ceiling: number }
}

const TERMINAL: readonly GoalState[] = ['done', 'stopped-budget', 'stopped-user']

export function isTerminal(g: Goal): boolean {
  return TERMINAL.includes(g.state)
}

export function allChecked(g: Goal): boolean {
  return g.checklist.every((item) => item.done)
}

function invalid(message: string): GoalError {
  return new GoalError('invalid-input', message)
}

function buildChecklist(items: GoalInput['checklist']): ChecklistItem[] {
  const seen = new Set<string>()
  return (items ?? []).map((item) => {
    if (typeof item !== 'object' || item === null || typeof item.id !== 'string' || typeof item.label !== 'string') {
      throw invalid('checklist item needs a string id and label')
    }
    const label = item.label.trim()
    if (item.id === '' || label === '') throw invalid('checklist item needs a non-empty id and label')
    if (seen.has(item.id)) throw invalid(`duplicate checklist id: ${item.id}`)
    seen.add(item.id)
    return { id: item.id, label, done: false }
  })
}

function buildVerify(argv: GoalInput['verify']): readonly string[] | null {
  if (argv === undefined) return null
  if (argv.length === 0 || argv.some((arg) => typeof arg !== 'string' || arg === '')) {
    throw invalid('verify command must be a non-empty argv array of non-empty strings')
  }
  return [...argv]
}

export function createGoal(input: GoalInput): Goal {
  if (typeof input?.text !== 'string') throw invalid('goal text must be a string')
  if (typeof input.budget !== 'object' || input.budget === null) throw invalid('goal budget is required')
  const text = input.text.trim()
  if (text === '') throw invalid('goal text must not be empty')
  if (input.budget.unit !== 'steps' && input.budget.unit !== 'tokens') {
    throw invalid(`unknown budget unit: ${String(input.budget.unit)}`)
  }
  let budget: Budget
  try {
    budget = newBudget(input.budget.ceiling)
  } catch (err) {
    throw invalid((err as Error).message)
  }
  return {
    text,
    checklist: buildChecklist(input.checklist),
    verify: buildVerify(input.verify),
    budget: { unit: input.budget.unit, budget },
    state: 'idle',
    lastVerify: null,
  }
}

function requireState(g: Goal, allowed: readonly GoalState[], action: string): void {
  if (!allowed.includes(g.state)) {
    throw new GoalError('invalid-transition', `cannot ${action} from state ${g.state}`)
  }
}

function moveTo(g: Goal, state: GoalState, patch: Partial<Goal> = {}): Goal {
  return { ...g, ...patch, state }
}

function requireComplete(g: Goal): void {
  if (!allChecked(g)) {
    throw new GoalError('incomplete-checklist', 'every checklist item must be done before verifying')
  }
}

// idle -> running
export function start(g: Goal): Goal {
  requireState(g, ['idle'], 'start')
  return moveTo(g, 'running')
}

// Ticks (or unticks, with done = false) one item. Allowed while idle or running.
export function checkItem(g: Goal, id: string, done = true): Goal {
  requireState(g, ['idle', 'running'], 'check item')
  if (!g.checklist.some((item) => item.id === id)) {
    throw new GoalError('unknown-item', `unknown checklist item: ${id}`)
  }
  const checklist = g.checklist.map((item) => (item.id === id ? { ...item, done } : item))
  return moveTo(g, g.state, { checklist })
}

// running -> done (no verify command, checklist complete)
// running -> verifying (verify command present, checklist complete)
export function requestVerify(g: Goal): Goal {
  requireState(g, ['running'], 'request verify')
  requireComplete(g)
  return g.verify === null ? moveTo(g, 'done') : moveTo(g, 'verifying')
}

// verifying -> done (passed, checklist still complete)
// verifying -> running (failed; the agent keeps working)
export function recordVerify(g: Goal, result: VerifyResult): Goal {
  requireState(g, ['verifying'], 'record verify')
  requireComplete(g)
  return moveTo(g, result.passed ? 'done' : 'running', { lastVerify: result })
}

// Charges the goal budget while running or verifying. Over the ceiling it throws and leaves g unchanged.
export function spend(g: Goal, amount: number): Goal {
  requireState(g, ['running', 'verifying'], 'spend budget')
  const r = charge(g.budget.budget, amount)
  if (!r.ok) throw new GoalError('budget-exceeded', r.reason)
  return { ...g, budget: { unit: g.budget.unit, budget: r.value } }
}

// running or verifying -> stopped-budget. The caller decides that the budget cannot cover another step.
export function exhaust(g: Goal): Goal {
  requireState(g, ['running', 'verifying'], 'exhaust budget')
  return moveTo(g, 'stopped-budget')
}

// idle, running or verifying -> stopped-user
export function stop(g: Goal): Goal {
  requireState(g, ['idle', 'running', 'verifying'], 'stop')
  return moveTo(g, 'stopped-user')
}
