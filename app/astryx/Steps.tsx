// @ts-nocheck
// The thread's work, at three levels (ZCode's shape on Astryx Collapsible): one muted line such as "Read 2 files,
// ran a command", then "Wrote 3 files", then each call with the command and what it printed.
import { Fragment, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { ClickableCard } from '@astryxdesign/core/ClickableCard'
import { CodeBlock } from '@astryxdesign/core/CodeBlock'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Icon } from '@astryxdesign/core/Icon'
import { Spinner } from '@astryxdesign/core/Spinner'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { Timer } from '@astryxdesign/core/Timer'
import { CheckCircleIcon, CheckIcon, ChevronRightIcon, ClipboardDocumentIcon, CommandLineIcon, MinusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { planNow, agentState, chainRows, duration, endedOf, foldRuns, commandFailure, pasteable, plural, stepGroups, stepSummary, toolCalls } from '../web/model.js'

const SHORT = 8
const link = (label, onClick, key) => <Button key={key} label={label} variant="ghost" size="sm" onClick={onClick} />
// Small icon + label button with a tooltip: the command's own actions (Copy, Run in terminal tab, Paste into terminal).
const s20Action = (label, tip, icon, onClick) => <Button key={label} label={label} tooltip={tip} variant="ghost" size="sm" className="s20-command-btn" icon={<Icon icon={icon} size="sm" />} onClick={onClick}>{label}</Button>
const Line = ({ verb, text, call }) => (
  <span className="fl-line">
    <b>{verb}</b>
    <span className="fl-line-text">{text}</span>
    {call?.additions > 0 && <span className="fl-pos">+{call.additions}</span>}
    {call?.deletions > 0 && <span className="fl-neg">-{call.deletions}</span>}
    {call?.status === 'error' && <span className="fl-neg">{call.name === 'Not done' ? '' : 'Failed'}</span>}
  </span>
)

// One look for the state of a subagent or command, here and in the Parallel execution panel.
export const DOT = { running: 'accent', done: 'success', failed: 'error', 'no-result': 'neutral' }
const MARKS = { done: [CheckIcon, 'success', 'Done'], failed: [XMarkIcon, 'error', 'Failed'], 'no-result': [MinusIcon, 'secondary', 'No result'], 'timed-out': [MinusIcon, 'warning', 'Timed out'], interrupted: [MinusIcon, 'warning', 'Interrupted'] }
export function Mark({ state }) {
  if (state === 'running') return <Spinner size="sm" label="Running" isLabelHidden />
  const [icon, color, label] = MARKS[state]
  return <Icon icon={icon} size="sm" color={color} label={label} />
}

// How long it took, or that it still runs. A time the server never sent is not made up.
export const Took = ({ state, startedAt, ms }) => (
  <span className="fl-took">
    {state === 'running' ? <>Running {startedAt ? <Timer startTime={startedAt} /> : null}</> : state === 'no-result' ? 'No result' : ms === undefined ? '' : duration(ms)}
  </span>
)

// The time is this command's own, from when it was allowed to run. Claude Code sends no output until it ends.
const RunningLine = ({ call }) => (
  <span className="fl-line">
    <Spinner size="sm" label="Running" isLabelHidden />
    <b>Running</b>
    <span className="fl-line-text">{call.about ?? call.target}</span>
    {call.startedAt ? <span className="fl-took"><Timer startTime={call.startedAt} /></span> : null}
  </span>
)

// One terminal block for the thread and the Terminal panel: folder and state above "$ command" and what it printed.
const S20Part = ({ label, text }) => {
  const [all, setAll] = useState(false)
  const lines = text.split('\n')
  return (
    <VStack gap={1} hAlign="stretch">
      <Text type="supporting" color="secondary">{label}</Text>
      <CodeBlock className="fl-term" code={all ? text : lines.slice(0, SHORT).join('\n')} hasCopyButton isWrapped maxHeight={all ? 352 : 160} size="sm" width="100%" />
      {lines.length > SHORT && link(all ? 'Show less' : `Show all ${lines.length} lines`, () => setAll(!all))}
    </VStack>
  )
}

// A command that failed: what it was for, why it stopped, what it printed apart, the command itself folded away.
const S20FailedBlock = ({ command, about, failure, children }) => {
  const [shown, setShown] = useState(false)
  return (
    <VStack gap={1} hAlign="stretch" className="fl-termblock s20-failed-block">
      <Text type="supporting"><b>{about ?? 'A command'}</b> did not finish.</Text>
      <Text type="supporting" color="error">Exit code {failure.code}: {failure.cause}.</Text>
      {failure.stdout && <S20Part label="Output" text={failure.stdout} />}
      {failure.stderr && <S20Part label="Errors" text={failure.stderr} />}
      {!failure.stdout && !failure.stderr && <Text type="supporting" color="secondary">It printed nothing.</Text>}
      {shown && <CodeBlock className="fl-term" code={`$ ${command}`} hasCopyButton isWrapped maxHeight={160} size="sm" width="100%" />}
      <HStack gap={1} className="fl-term-actions">
        {link(shown ? 'Hide command' : 'Show command', () => setShown(!shown))}
        {children}
      </HStack>
    </VStack>
  )
}

export function Terminal({ command, output, state, folder, about, children }) {
  const [all, setAll] = useState(false)
  const failure = state === 'Failed' ? commandFailure(output) : null
  if (failure) return <S20FailedBlock command={command} about={about} failure={failure}>{children}</S20FailedBlock>
  const lines = output ? output.split('\n') : []
  const exit = /(?:^|\n)(exit \d+|timed out)$/.exec(output ?? '')?.[1]
  const body = lines.length ? (all ? lines : lines.slice(-SHORT)).join('\n') : state === 'Running' ? 'No result yet. Output appears when it ends.' : 'No output.'
  return (
    <VStack gap={1} hAlign="stretch" className="fl-termblock">
      <CodeBlock className="fl-term" title={[folder, exit ?? state].filter(Boolean).join(' · ')} code={`$ ${command}\n${body}`} hasCopyButton isWrapped maxHeight={352} size="sm" width="100%" />
      <HStack gap={1} className="fl-term-actions">
        {lines.length > SHORT && link(all ? 'Show less' : `Show all ${lines.length} lines`, () => setAll(!all))}
        {children}
      </HStack>
    </VStack>
  )
}

// A raw command: mono, line breaks kept, long words wrapped (never cut), a height cap with Show all, and a copy
// button in its own column so it never floats over the text.
export function CommandLine({ text }) {
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState(false)
  const long = text.length > 240 || text.split('\n').length > 5
  return (
    <span className="s20-command-box">
      <code className={`fl-cmd s20-command-text${open ? ' is-open' : ''}`} title={text}>{text}</code>
      <button type="button" className="s20-command-btn" aria-label="Copy command" onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }, () => {})}>{done ? 'Copied' : 'Copy'}</button>
      {long && <button type="button" className="s20-command-btn s20-command-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button>}
    </span>
  )
}

const Plain = ({ text }) => <CodeBlock code={text} hasCopyButton isWrapped maxHeight={352} size="sm" width="100%" />

// What one call opens to. A changed file offers the task's diff of it, loaded only when asked.
// One call can change several files: each gets its own changes and its own way to Files.
function Box({ call, live, folder, onOpen, onPaste, diffOf }) {
  const [diff, setDiff] = useState(false)
  if (call.name === 'Ran') {
    return (
      <Terminal command={call.target} about={call.about} output={call.data} folder={folder} state={call.running ? (live ? 'Running' : 'No result') : endedOf(call.data) === 'timed-out' ? 'Timed out' : endedOf(call.data) === 'interrupted' ? 'Interrupted' : call.status === 'error' ? 'Failed' : 'Done'}>
        {s20Action('Copy', 'Copy the command to the clipboard', ClipboardDocumentIcon, () => navigator.clipboard.writeText(call.target))}
        {onPaste && s20Action('Run in terminal tab', 'Show this command in the Terminal panel', CommandLineIcon, () => onOpen('terminal', call.key))}
        {onPaste && pasteable(call.target) && s20Action('Paste into terminal', 'Type the command into the terminal without running it', CommandLineIcon, () => onPaste(call.target))}
      </Terminal>
    )
  }
  const paths = call.name === 'Wrote' || call.name === 'Updated' ? call.target.split(', ') : []
  const views = paths.flatMap((path) => {
    const view = diffOf?.(path)
    return view ? [{ path, view }] : []
  })
  return (
    <VStack gap={1} hAlign="stretch" className="fl-termblock">
      <Plain text={call.data ? `${call.target}\n${call.data}` : call.target} />
      <HStack gap={1} className="fl-term-actions">
        {views.length > 0 && link(diff ? 'Hide changes' : 'Show changes', () => setDiff(!diff))}
        {paths.map((path) => link(paths.length > 1 ? `Open ${path.split('/').pop()} in Files` : 'Open in Files', () => onOpen('files', path), path))}
      </HStack>
      {diff && views.map(({ path, view }) => (
        <Fragment key={path}>
          <Text type="supporting" color="secondary">Everything this task changed in {path}.</Text>
          {view}
        </Fragment>
      ))}
    </VStack>
  )
}

// `live` is true only in the turn that is working now: an old command without a result is not running.
// The key holds the status, so a command that fails while its row is on screen opens.
const Call = ({ call, ...on }) => (
  <div data-call={call.key}>
    <Collapsible key={call.status} className="fl-step" defaultIsOpen={call.status === 'error' && call.name === 'Ran'} trigger={on.live && call.running ? <RunningLine call={call} /> : <Line verb={call.name === 'Not done' ? 'Not run' : call.name} text={call.target} call={call} />}>
      <Box call={call} {...on} />
    </Collapsible>
  </div>
)

// One call stays one row; neighbours of a kind fold under one row with a count. A group holding a failure is open.
export const Calls = ({ calls, ...on }) =>
  stepGroups(calls).map((g) =>
    g.calls.length === 1 ? (
      <Call key={g.key} call={g.calls[0]} {...on} />
    ) : (
      <Collapsible key={`${g.key}-${g.failed}`} className="fl-step" defaultIsOpen={g.failed} trigger={<Line verb={g.verb} text={g.summary} call={g.failed ? { status: 'error' } : undefined} />}>
        <div className="fl-nest">{g.calls.map((c) => <Call key={c.key} call={c} {...on} />)}</div>
      </Collapsible>
    ),
  )

// One action of the chain: a status mark, what it is for in plain words, how long it took, and what plan step it
// belongs to when that is known. A command's raw line sits under it in mono, wrapped and never cut; it opens to its
// output. `busy` says this turn works now, so a call with no result yet is running and not lost.
const stateOf = (call, busy) => (call.running ? (busy ? 'running' : 'no-result') : (call.name === 'Ran' && endedOf(call.data)) || (call.status === 'error' ? 'failed' : 'done'))
const wordsOf = (call) => (call.name === 'Ran' ? call.about ?? 'Ran a command' : call.name === 'Not done' && call.about ? `Not run: ${call.about}` : `${call.name === 'Not done' ? 'Not run' : call.name} ${call.target}`)
function Action({ call, busy, step, ...on }) {
  const state = stateOf(call, busy)
  const failedRun = call.status === 'error' && call.name === 'Ran'
  // The output is built when the row is first opened, not for every closed row: 500 actions stay 500 light rows.
  const [built, build] = useState(failedRun)
  return (
    <li data-call={call.key} className="fl-act-item">
      <Collapsible key={call.status} className="fl-step fl-act" defaultIsOpen={failedRun} onOpenChange={(open) => open && build(true)} trigger={
        <span className="fl-act-row">
          <span className="fl-act-mark"><Mark state={state} /></span>
          <span className="fl-act-body">
            <span className="fl-line">
              <span className="fl-act-label">{wordsOf(call)}</span>
              {call.additions > 0 && <span className="fl-pos">+{call.additions}</span>}
              {call.deletions > 0 && <span className="fl-neg">-{call.deletions}</span>}
              {state === 'failed' && call.name !== 'Not done' && <span className="fl-neg">Failed</span>}
              {(state === 'timed-out' || state === 'interrupted') && <span className="s20-ran-end">{state === 'timed-out' ? 'Timed out' : 'Interrupted'}</span>}
              {step >= 0 && <span className="fl-elapsed fl-plantag">Step {step + 1}</span>}
              <Took state={state} startedAt={call.startedAt} ms={call.ms} />
            </span>
            {(call.name === 'Ran' || (call.name === 'Not done' && call.about)) && <CommandLine text={call.target} />}
          </span>
        </span>
      }>
        {built && <Box call={call} live={busy} {...on} />}
      </Collapsible>
    </li>
  )
}

// The thread's work as an ordered chain. While the turn works, every action is its own row in time order and only a
// long run of one kind folds, with its count and a way to open every row. The action running now is the "Now" row
// under the thread (`live`), so it is not drawn twice. After the turn, finished steps are one muted line that opens
// to all of them. What failed, was refused or waits is never under a fold.
export function Steps({ calls, live, busy, stepOf, ...on }) {
  const shown = live ? calls.filter((c) => !c.running) : calls
  const rows = busy ? chainRows(shown) : foldRuns(shown)
  const item = (c) => <Action key={c.key} call={c} busy={busy} step={stepOf?.(c.key) ?? -1} {...on} />
  if (!rows.length) return null
  return (
    <ol className="fl-chain" aria-label="Actions, in the order they ran">
      {rows.map((run) =>
        run.fold && run.calls.length > 1 ? (
          <li key={run.key}>
            <Collapsible className="fl-step fl-summary" defaultIsOpen={false} trigger={
              <span className="fl-line">
                <span className="fl-line-text">{run.summary ?? stepSummary(run.calls)}</span>
                <span className="fl-elapsed">Show all {run.calls.length}</span>
              </span>
            }>
              <ol className="fl-nest fl-chain">{run.calls.map(item)}</ol>
            </Collapsible>
          </li>
        ) : (
          run.calls.map(item)
        ),
      )}
    </ol>
  )
}

// Opens every folded row around a message or a call, then scrolls to it ("Show in thread" and the pinned list). A
// subagent's own steps are not drawn in the thread: its square in the agents card stands for them.
export function reveal(key) {
  const find = (by) => document.querySelector(`.fl-main [${by}="${key}"]:not(.fl-preview *)`)
  const el = find('data-call') ?? find('data-steps~')
  for (let up = el?.parentElement; up; up = up.parentElement) {
    const trigger = up.querySelector(':scope > [aria-expanded="false"]')
    if (trigger && !trigger.contains(el)) trigger.click()
  }
  setTimeout(() => el?.scrollIntoView({ block: 'center' }), 50)
}

export const agentCalls = (a) => toolCalls(a.steps)

// Subagents started side by side: one card with their names, how many, how long, and a square for each, which opens
// the Parallel execution tab on this turn's run (`run`). What failed or was refused inside them stays listed under it.
// `alive` says the thread still works on this turn: without it, an agent with no result is not running.
export function Agents({ agents, alive, run, ...on }) {
  const rows = agents.map((a) => ({ a, calls: agentCalls(a), state: agentState(a, alive) }))
  const [running, failed, silent] = ['running', 'failed', 'no-result'].map((s) => rows.filter((r) => r.state === s).length)
  // A time is given only when every start, and for a finished card every end, is known.
  const began = agents.every((a) => a.startedAt) ? Math.min(...agents.map((a) => a.startedAt)) : 0
  const took = !began ? null : running ? <Timer startTime={began} /> : agents.every((a) => a.endedAt) ? duration(Math.max(...agents.map((a) => a.endedAt)) - began) : null
  const broken = rows.flatMap(({ a, calls, state }) => [
    ...(state === 'failed' ? [{ key: `${a.key}-failed`, name: 'Agent', target: a.title, status: 'error', data: a.result }] : []),
    ...calls.filter((c) => c.status === 'error'),
  ])
  const title = agents.map((a) => a.title).join(', ')
  return (
    <VStack gap={1} hAlign="stretch">
      <ClickableCard label={`${title}: open in Parallel execution`} variant="muted" padding={3} width="100%" className="fl-agents" onClick={() => on.onOpen('parallel', run)}>
        <HStack gap={3} vAlign="center">
          <VStack gap={1} hAlign="stretch" className="fl-agents-body">
            <Text type="label" weight="semibold" maxLines={1}>{title}</Text>
            <span className="fl-line">
              <span className="fl-line-text">{[plural(agents.length, 'agent'), failed && `${failed} failed`, silent && `${silent} without a result`].filter(Boolean).join(' · ')}</span>
              {took && <span className="fl-elapsed">{took}</span>}
              <span className="fl-dots fl-squares">
                {rows.map(({ a, calls, state }) => (
                  <span key={a.key} data-call={a.key} data-steps={calls.map((c) => c.key).join(' ')}>
                    <StatusDot variant={DOT[state]} isPulsing={state === 'running'} label={`${a.title}: ${state.replace('-', ' ')}`} />
                  </span>
                ))}
              </span>
            </span>
          </VStack>
          <Icon icon={ChevronRightIcon} size="sm" color="secondary" />
        </HStack>
      </ClickableCard>
      {broken.length > 0 && <div className="fl-nest">{broken.map((c) => <Call key={c.key} call={c} {...on} />)}</div>}
    </VStack>
  )
}

// The plan, from Claude's to-do list. While the task works, the step Claude says it is on spins, else the first
// unfinished one. An idle task shows none running.
export function Checklist({ items, busy, counts }) {
  const current = planNow(items, busy)
  return (
    <ul className="fl-todo">
      {items.map((i, n) => (
        <li key={i.id} className={i.done ? 'is-done' : n === current ? 'is-now' : ''}>
          {i.done ? <Icon icon={CheckCircleIcon} size="sm" label="Done" /> : n === current ? <Spinner size="sm" label="In progress" isLabelHidden /> : <i role="img" aria-label="Not started" />}
          <span>{i.label}</span>
          {counts?.[n] > 0 && <span className="fl-elapsed fl-todo-n">{plural(counts[n], 'action')}</span>}
        </li>
      ))}
    </ul>
  )
}

// Which plan step each action ran under, when this window saw it happen: the step marked in progress as the action
// first appeared. Actions already there when the thread opened are not linked: nothing is guessed. Counts per step too.
export function usePlanLinks(id, items, busy, rows) {
  const seen = useRef({ id: '', map: new Map() })
  if (seen.current.id !== id) seen.current = { id, map: new Map(), fresh: true }
  const { map } = seen.current
  const now = planNow(items, busy)
  for (const r of rows) {
    for (const it of r.items ?? []) {
      if (!it.call && !/^(Wrote|Updated|Read|Ran)\b/.test(it.text)) continue
      if (!map.has(it.key)) map.set(it.key, seen.current.fresh ? -1 : now)
    }
  }
  if (seen.current.fresh && rows.length) seen.current.fresh = false
  const counts = []
  for (const n of map.values()) if (n >= 0) counts[n] = (counts[n] ?? 0) + 1
  return { stepOf: (key) => map.get(key) ?? -1, counts }
}
