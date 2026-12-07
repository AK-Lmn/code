// @ts-nocheck
// The thread's work, at three levels (ZCode's shape on Astryx Collapsible): one muted line such as "Read 2 files,
// ran a command", then "Wrote 3 files", then each call with the command and what it printed.
import { Fragment, useEffect, useState } from 'react'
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
import { CheckCircleIcon, CheckIcon, ChevronRightIcon, MinusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { agentState, duration, foldRuns, pasteable, plural, stepGroups, stepSummary, toolCalls } from '../web/model.js'

const SHORT = 8
const link = (label, onClick, key) => <Button key={key} label={label} variant="ghost" size="sm" onClick={onClick} />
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
const MARKS = { done: [CheckIcon, 'success', 'Done'], failed: [XMarkIcon, 'error', 'Failed'], 'no-result': [MinusIcon, 'secondary', 'No result'] }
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

function useNow() {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

// No timer here: the server sends no start time for a command, and the Working line below counts the turn.
const RunningLine = ({ call }) => (
  <span className="fl-line">
    <Spinner size="sm" label="Running" isLabelHidden />
    <b>Running</b>
    <span className="fl-line-text">{call.target}</span>
  </span>
)

// One terminal block for the thread and the Terminal panel: folder and state above "$ command" and what it printed.
export function Terminal({ command, output, state, folder, children }) {
  const [all, setAll] = useState(false)
  const lines = output ? output.split('\n') : []
  const exit = /(?:^|\n)(exit \d+|timed out)$/.exec(output ?? '')?.[1]
  const body = lines.length ? (all ? lines : lines.slice(-SHORT)).join('\n') : state === 'Running' ? 'No result yet.' : 'No output.'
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

const Plain = ({ text }) => <CodeBlock code={text} hasCopyButton isWrapped maxHeight={352} size="sm" width="100%" />

// What one call opens to. A changed file offers the task's diff of it, loaded only when asked.
// One call can change several files: each gets its own changes and its own way to Files.
function Box({ call, live, folder, onOpen, onPaste, diffOf }) {
  const [diff, setDiff] = useState(false)
  if (call.name === 'Ran') {
    return (
      <Terminal command={call.target} output={call.data} folder={folder} state={call.running ? (live ? 'Running' : 'No result') : call.status === 'error' ? 'Failed' : 'Done'}>
        {link('Copy command', () => navigator.clipboard.writeText(call.target))}
        {link('Open in Terminal', () => onOpen('terminal', call.key))}
        {onPaste && pasteable(call.target) && link('Paste into terminal', () => onPaste(call.target))}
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

// Finished steps are one muted line, in the words of the tools that ran, that opens to them. What failed, was refused
// or still runs stays out of it, in rows of its own: never under a count, where two warnings would be out of sight.
export const Steps = ({ calls, ...on }) =>
  foldRuns(calls).map((run) =>
    run.fold ? (
      <Collapsible key={run.key} className="fl-step fl-summary" defaultIsOpen={false} trigger={<span className="fl-line"><span className="fl-line-text">{stepSummary(run.calls)}</span></span>}>
        <div className="fl-nest">
          {run.calls.length > 1 ? <Calls calls={run.calls} {...on} /> : <div data-call={run.calls[0].key}><Box call={run.calls[0]} {...on} /></div>}
        </div>
      </Collapsible>
    ) : (
      <Fragment key={run.key}>{run.calls.map((c) => <Call key={c.key} call={c} {...on} />)}</Fragment>
    ),
  )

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

export function Working({ since, step }) {
  const now = useNow()
  return (
    <span className="fl-line fl-working">
      <Spinner size="sm" label="Working" isLabelHidden />
      <span className="fl-line-text">{step || 'Working'}</span>
      {since && <span>{duration(now - since)}</span>}
    </span>
  )
}

// The plan, from Claude's to-do list. While the task works, the step Claude says it is on spins. No step is guessed:
// a list left over from an earlier turn has none marked.
export function Checklist({ items, busy }) {
  const current = busy ? items.findIndex((i) => i.active && !i.done) : -1
  return (
    <ul className="fl-todo">
      {items.map((i, n) => (
        <li key={i.id} className={i.done ? 'is-done' : n === current ? 'is-now' : ''}>
          {i.done ? <Icon icon={CheckCircleIcon} size="sm" label="Done" /> : n === current ? <Spinner size="sm" label="In progress" isLabelHidden /> : <i role="img" aria-label="Not started" />}
          <span>{i.label}</span>
        </li>
      ))}
    </ul>
  )
}
