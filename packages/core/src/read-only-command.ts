// docs/known-limits.md: a Claude Code `Bash` line that is plainly read-only runs without a card. Strict on purpose: a line this file
// does not fully understand is not allowed here, so it asks as before. No IO beyond resolving paths.
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { isInside, realpathOfExisting, resolveInProject } from './paths'

// Per program: `flags` take no value, `valued` take one (glued or next word). Every other option, and every
// long option, is refused: no -o (sort), -r/-R (grep, ls), -e/-f (grep), -f (tail), --output, --exec and the like.
type Spec = { flags: string; valued?: string; num?: boolean; max?: number }
const NUM: Spec = { flags: 'qv', valued: 'nc', num: true }
const SPECS: Record<string, Spec> = {
  cat: { flags: 'AbeEnstTuv' }, ls: { flags: '1aAdFhlpqrSt' }, head: NUM, tail: NUM, wc: { flags: 'lwcmL' },
  grep: { flags: 'iEFGvnclLhHwxosqaIzZ', valued: 'mABC' }, cut: { flags: 'ns', valued: 'dfcb' },
  sort: { flags: 'bdfghinrsuVM', valued: 'kt' }, uniq: { flags: 'cdiu', valued: 'fsw', max: 1 }, // uniq's 2nd operand is a file it writes
}
const FILTERS = new Set(['head', 'tail', 'grep', 'cut', 'wc', 'sort', 'uniq']) // the only programs after a pipe
const FREE = ['cut:d', 'sort:t'] // values that are text, not numbers or ranges

// Words of each pipe segment, or null. Unquoted: letters, digits and . / , : + @ = - only (no $ ` ; & < > ( ) { } * ? [ ] ~ ! # \ ^).
// '' keeps everything but the quote; "" refuses $ ` \ !. A word may not start with an unquoted = (zsh runs it as a command).
function split(cmd: string): string[][] | null {
  if (/[\x00-\x1f\x7f]/.test(cmd)) return null
  const segs: string[][] = [[]]
  let cur: string | null = null
  let q = ''
  const end = () => { if (cur !== null) segs[segs.length - 1].push(cur); cur = null }
  for (const c of cmd) {
    if (q) {
      if (c === q) q = ''
      else if (q === '"' && '$`\\!'.includes(c)) return null
      else cur = (cur ?? '') + c
    } else if (c === ' ') end()
    else if (c === '|') { end(); segs.push([]) }
    else if (c === "'" || c === '"') { q = c; cur ??= '' }
    else if (/[\w./,:+@-]/.test(c) || (c === '=' && cur !== null)) cur = (cur ?? '') + c
    else return null
  }
  end()
  return q || segs.length > 4 || segs.some((s) => s.length === 0) ? null : segs
}

// The path operands of one command, or null when an option or value is not on its list.
function operands(prog: string, args: string[]): string[] | null {
  const s = SPECS[prog]
  const paths: string[] = []
  let pattern = prog === 'grep'
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-') return null
    if (!a.startsWith('-')) {
      if (pattern) pattern = false
      else paths.push(a)
      continue
    }
    for (let j = 1; j < a.length; j++) {
      const c = a[j]
      if (s.valued?.includes(c)) {
        const v = a.slice(j + 1) || args[++i]
        if (v === undefined || v.length > 200 || !(FREE.includes(`${prog}:${c}`) || (prog === 'sort' && c === 'k' ? /^[\d.,bdfghinrMV]+$/ : /^[\d,+-]+$/).test(v))) return null
        break
      }
      if (!s.flags.includes(c) && !(s.num && /\d/.test(c))) return null
    }
  }
  return paths.length > (s.max ?? 1e9) ? null : paths
}

/** True only for a line of cat, ls, head, tail, grep, cut, sort, uniq and wc (after a pipe only the filters) whose paths stay in the project. */
export function readOnlyCommand(command: string, cwd: string, root: string, folders: readonly string[], dataDir: string): boolean {
  const segs = command.length <= 2000 ? split(command) : null
  if (!segs) return false
  try {
    const dir = realpathOfExisting(cwd)
    const base = [realpathSync(resolve(root)), ...folders].find((d) => isInside(d, dir))
    if (!base) return false
    resolveInProject(base, dir, dataDir) // the folder itself: not .git, not app data
    return segs.every(([prog, ...args], i) => {
      if (!Object.hasOwn(SPECS, prog)) return false
      if (i > 0 && !FILTERS.has(prog)) return false
      const paths = operands(prog, args)
      return paths !== null && paths.every((p) => !p.split('/').includes('..') && !!resolveInProject(base, resolve(dir, p), dataDir))
    })
  } catch {
    return false
  }
}
