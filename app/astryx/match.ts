// Where `q` starts in `text`, ignoring case; matches do not overlap.
export function matchOffsets(text: string, q: string): number[] {
  const out: number[] = []
  const hay = text.toLowerCase()
  const needle = q.toLowerCase()
  if (!needle) return out
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push(i)
  return out
}

// Ranges of every case-insensitive match of `q` in the text under `root`.
export function findRanges(root: Node, q: string): Range[] {
  const out: Range[] = []
  const needle = q.toLowerCase()
  if (!needle) return out
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    for (const i of matchOffsets(n.nodeValue ?? '', needle)) {
      const r = new Range()
      r.setStart(n, i)
      r.setEnd(n, i + needle.length)
      out.push(r)
    }
  }
  return out
}
