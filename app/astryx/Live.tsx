// @ts-nocheck
// How a working task is going: the line at the end of the thread, and when the Parallel execution tab offers itself.
import { useEffect, useRef, useState } from 'react'
import { Spinner } from '@astryxdesign/core/Spinner'
import { duration, KEEP_COMMAND_MS, liveWork } from '../web/model.js'

function useNow() {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

// One short line: what runs now and for how long. The steps above name the commands. Only after a quiet half minute
// does it add what finished last, so a long wait does not look stuck. A time that was never written down is left out.
export function Working({ rows }) {
  const now = useNow()
  const since = rows.findLast((r) => r.role === 'user')?.at
  const { running, last, activeAt } = liveWork(rows)
  const [step] = running
  return (
    <div className="fl-working">
      <span className="fl-line">
        <Spinner size="sm" label="Working" isLabelHidden />
        <span className="fl-line-text">{!step ? 'Working' : step.name.startsWith('Agent: ') ? step.name : step.about ?? 'Running a command'}</span>
        {step?.startedAt && <span className="fl-elapsed">{duration(now - step.startedAt)}</span>}
        {running.length > 1 && <span className="fl-elapsed">+{running.length - 1} more</span>}
        {since && <span className="fl-took">{duration(now - since)} total</span>}
      </span>
      {activeAt > 0 && now - activeAt > 30_000 && (
        <span className="fl-line">
          <span className="fl-elapsed">Last activity {duration(now - activeAt)} ago</span>
          {last && <span className="fl-line-text">· {last.failed ? 'Failed last' : 'Finished last'}: {last.name}</span>}
          {last?.ms !== undefined && <span className="fl-elapsed">took {duration(last.ms)}</span>}
        </span>
      )}
    </div>
  )
}

// The Parallel execution tab appears when a run starts agents, or a command has run for a while, without taking the
// person away from what they read. Once for each turn, so a tab they closed stays closed until the next one.
export function useOfferParallel(agent, add) {
  const offered = useRef(new Set())
  const { current, commands } = agent.parallel
  const turn = `${agent.activeId}:${agent.rows.findLast((r) => r.role === 'user')?.key}`
  const since = Math.min(...commands.map((c) => c.startedAt ?? Infinity))
  const agents = current !== null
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
