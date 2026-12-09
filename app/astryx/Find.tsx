// Find in the open thread (Cmd+F): highlights every match with the CSS Custom Highlight API, no DOM changes, and steps through them.
import { useEffect, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { ChevronDownIcon, ChevronUpIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { findRanges } from './match'

export function Find({ taskId }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const [count, setCount] = useState(0)
  const ranges = useRef([])
  const mark = (list, cur) => {
    const h = globalThis.CSS?.highlights
    if (!h) return
    h.delete('fl-find')
    h.delete('fl-find-now')
    if (list.length) h.set('fl-find', new Highlight(...list))
    if (list[cur]) h.set('fl-find-now', new Highlight(list[cur]))
  }
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f' && !e.shiftKey) {
        e.preventDefault()
        setOpen(true)
        setTimeout(() => document.querySelector('.fl-find input')?.select(), 0)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  // The thread changes under the box: look again when the text, the task or the number of rows changes.
  useEffect(() => {
    if (!open || !q) { ranges.current = []; setCount(0); mark([], 0); return }
    const run = () => {
      const roots = [...document.querySelectorAll('[data-call]')]
      const list = roots.flatMap((r) => findRanges(r, q))
      ranges.current = list
      setCount(list.length)
      return list
    }
    const list = run()
    const cur = Math.min(at, Math.max(list.length - 1, 0))
    mark(list, cur)
    list[cur]?.startContainer.parentElement?.scrollIntoView({ block: 'center' })
  }, [open, q, at, taskId])
  useEffect(() => { setAt(0) }, [q, taskId])
  useEffect(() => () => mark([], 0), [])
  const step = (d) => count && setAt((a) => (a + d + count) % count)
  const close = () => { setOpen(false); mark([], 0) }
  if (!open) return null
  return (
    <HStack gap={1} vAlign="center" className="fl-find">
      <TextInput label="Find in thread" isLabelHidden size="sm" value={q} onChange={setQ} placeholder="Find in thread" hasAutoFocus autoComplete="off"
        onKeyDown={(e) => { if (e.key === 'Enter') step(e.shiftKey ? -1 : 1); if (e.key === 'Escape') close() }} />
      <Text type="supporting" color="secondary">{q ? (count ? `${Math.min(at, count - 1) + 1}/${count}` : 'No match') : ''}</Text>
      <Button label="Previous match" variant="ghost" size="sm" isIconOnly isDisabled={!count} icon={<Icon icon={ChevronUpIcon} size="sm" />} onClick={() => step(-1)} />
      <Button label="Next match" variant="ghost" size="sm" isIconOnly isDisabled={!count} icon={<Icon icon={ChevronDownIcon} size="sm" />} onClick={() => step(1)} />
      <Button label="Close find" variant="ghost" size="sm" isIconOnly icon={<Icon icon={XMarkIcon} size="sm" />} onClick={close} />
    </HStack>
  )
}
