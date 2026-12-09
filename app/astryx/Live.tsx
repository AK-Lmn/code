// @ts-nocheck
// How a working task is going: the line at the end of the thread, and when the Background tasks tab offers itself.
import { useEffect, useRef, useState } from 'react'
import { Spinner } from '@astryxdesign/core/Spinner'
import { duration, KEEP_COMMAND_MS, liveWork } from '../web/model.js'
import { CommandLine, Mark } from './Steps'

function useNow() {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

// The end of the chain: "Now" is the action that runs, on the theme's subtle surface, with what it is for and its own
// time. The command's raw line sits under it. After a quiet half minute "Last activity" says how long it has been and
// the action that finished last follows in words (it is the last row of the chain above, so it is not drawn twice), so a long wait does not look stuck. A time that was never
// written down is left out. Only the Now row is announced when it changes.
export function Working({ rows }) {
  const now = useNow()
  const since = rows.findLast((r) => r.role === 'user')?.at
  const { running, last, activeAt } = liveWork(rows)
  const [step] = running
  const agent = step?.name.startsWith('Agent: ')
  const words = !step ? 'Working' : agent ? step.name : step.about ?? 'Running a command'
  return (
    <div className="fl-working">
      <div className="fl-now">
        <div className="fl-act-row">
          <span className="fl-act-mark"><Spinner size="sm" label="Working" isLabelHidden /></span>
          <span className="fl-act-body">
            <span className="fl-line">
              <b className="fl-now-tag">Now</b>
              <span className="fl-act-label" role="status" aria-live="polite" aria-atomic="true">{words}</span>
              {step?.startedAt && <span className="fl-took">{duration(now - step.startedAt)}</span>}
            </span>
            {step && !agent && <CommandLine text={step.name} />}
          </span>
        </div>
        {/* Actions that run side by side with it are rows too, so none of them is out of sight. */}
        {running.length > 1 && (
          <ul className="fl-chain fl-now-more" aria-label="Also running">
            {running.slice(1, 6).map((r, n) => (
              <li key={n} className="fl-act-item">
                <span className="fl-act-row">
                  <span className="fl-act-mark"><Mark state="running" /></span>
                  <span className="fl-act-body">
                    <span className="fl-line">
                      <span className="fl-act-label">{r.name.startsWith('Agent: ') ? r.name : r.about ?? 'Running a command'}</span>
                      {r.startedAt && <span className="fl-took">{duration(now - r.startedAt)}</span>}
                    </span>
                    {!r.name.startsWith('Agent: ') && <CommandLine text={r.name} />}
                  </span>
                </span>
              </li>
            ))}
            {running.length > 6 && <li className="fl-elapsed">+{running.length - 6} more running</li>}
          </ul>
        )}
        {since && <span className="fl-line fl-now-meta"><span className="fl-took">{duration(now - since)} total</span></span>}
      </div>
      {activeAt > 0 && now - activeAt > 30_000 && (
        <div className="fl-quiet">
          <span className="fl-elapsed">Last activity {duration(now - activeAt)} ago</span>
          {last && (
            <span className="fl-line fl-quiet-last">
              <Mark state={last.failed ? 'failed' : 'done'} />
              <span className="fl-act-label">{last.failed ? 'Failed last' : 'Finished last'}: {last.command !== undefined ? last.about ?? 'Ran a command' : last.name}</span>
              {last.ms !== undefined && <span className="fl-took">{duration(last.ms)}</span>}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

// The one line a working turn folds into, in words that follow what happens: Thinking when nothing runs, what the action
// is for (or "Running a command") when one does, the agent's name, "Running N actions" when several do. With its time.
export function WorkLine({ rows }) {
  const now = useNow()
  const { running } = liveWork(rows)
  const [step] = running
  const words = !step ? 'Thinking' : running.length > 1 ? `Running ${running.length} actions` : step.name.startsWith('Agent: ') ? step.name : step.about ?? 'Running a command'
  const since = rows.findLast((r) => r.role === 'user')?.at
  return (
    <span className="fl-line">
      <Spinner size="sm" label="Working" isLabelHidden />
      <span className="fl-line-text" role="status" aria-live="polite" aria-atomic="true">{words}</span>
      {since && <span className="fl-took">{duration(now - since)}</span>}
    </span>
  )
}

// The Background tasks tab appears when a run starts agents, or a command has run for a while, without taking the
// person away from what they read. Once for each turn, so a tab they closed stays closed until the next one.
export function useOfferParallel(agent, add) {
  const offered = useRef(new Set())
  const { running, fanout } = agent.parallel
  const turn = `${agent.activeId}:${agent.rows.findLast((r) => r.role === 'user')?.key}`
  const since = Math.min(...running.filter((c) => c.kind === 'command').map((c) => c.startedAt ?? Infinity))
  const agents = fanout
  useEffect(() => {
    if (offered.current.has(turn) || (!agents && since === Infinity)) return
    const offer = () => {
      offered.current.add(turn)
      add('parallel')
    }
    const t = setTimeout(offer, agents ? 0 : Math.max(0, since + KEEP_COMMAND_MS - Date.now()))
    return () => clearTimeout(t)
  }, [turn, agents, since])
}
