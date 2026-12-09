// @ts-nocheck
// The task header keeps its title wide enough to read. When the chat column is too narrow for every control,
// the least needed ones move into the ... menu, in this order: Share, Report a bug, Open in, folder, branch (the branch is the last to go).
import { useEffect, useState } from 'react'

const STEPS = [1000, 920, 840, 760, 680]

export const topbarHidden = (width) => (width ? STEPS.filter((s) => width < s).length : 0)

// How many of the controls are folded away at the width of the chat column now.
export function useTopbarFit(page) {
  const [hidden, setHidden] = useState(0)
  useEffect(() => {
    const chat = document.querySelector('.fl-chat')
    if (!chat) return undefined
    const watch = new ResizeObserver(() => setHidden(topbarHidden(chat.getBoundingClientRect().width)))
    watch.observe(chat)
    return () => watch.disconnect()
  }, [page])
  return hidden
}

// The menu entries for the controls that are folded away.
export function topbarItems(hidden, { share, report, folder, branch }) {
  const rows = [
    ['Share', share], ['Report a bug', report], ['Open in Finder / Terminal', null],
    folder && [`Folder: ${folder}`, null], branch && [`Branch: ${branch}`, null],
  ].filter(Boolean).slice(0, hidden)
  return rows.map(([label, onClick]) => ({ label, onClick, isDisabled: !onClick }))
}
