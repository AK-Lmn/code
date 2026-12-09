// @ts-nocheck
// The width of the chat column decides how many header controls fold into the ... menu (see topbar.ts).
import { useEffect, useState } from 'react'
import { topbarHidden } from './topbar'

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
