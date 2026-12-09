// A task's own git worktree and branch (ADR-146). Made with `git worktree add` under <dataDir>/worktrees/<project>/<task>
// (or <project>/.claude/worktrees when the repository already uses that), on a new branch claude/<slug>-<6hex> cut from
// the default branch, else from the checkout's HEAD. git always gets a fixed argv and no shell, and the repository's own
// hooks and config keys that run code are switched off (GUARD). Nothing here touches the main checkout's files or branch.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { GUARD, runGit } from '../../packages/core/src/git'
import { isInside, realpathOfExisting } from '../../packages/core/src/paths'

export interface Worktree {
  path: string
  /** The branch it was made on. The page shows the live one, which the task may have switched. */
  branch: string
  /** What the branch was cut from: a branch name, or HEAD. */
  base: string
  /** A fork of a task that has one shares its folder and never removes it. */
  shared?: boolean
}

const git = (cwd: string, ...argv: string[]) => runGit(cwd, [...GUARD, ...argv], 20_000)
const BRANCH = /^claude\/[a-z0-9]+(-[a-z0-9]+)*-[0-9a-f]{6}$/
const NAME = /^[\w./-]{1,200}$/

/** The words of a task title as one safe path and branch segment: [a-z0-9] and single dashes, never empty. */
export const slug = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '') || 'task'

export const isGitRepo = (repo: string): boolean => existsSync(join(repo, '.git'))

// <project>/.claude/worktrees only when the repository already has it; else the data folder, one folder per project.
function homes(repo: string, dataDir: string): { own: string; data: string } {
  const real = realpathOfExisting(repo)
  return { own: join(real, '.claude', 'worktrees'), data: join(realpathOfExisting(dataDir), 'worktrees', createHash('sha256').update(real).digest('hex').slice(0, 12)) }
}

async function baseOf(repo: string): Promise<string> {
  const head = await git(repo, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')
  for (const c of [head.ok ? head.stdout.trim() : '', 'main', 'master']) {
    if (NAME.test(c) && !c.startsWith('-') && (await git(repo, 'rev-parse', '--verify', '--quiet', `${c}^{commit}`)).ok) return c
  }
  return 'HEAD'
}

/** Makes the worktree and its branch. Throws an Error with git's own reason when it cannot. */
export async function createWorktree(repo: string, dataDir: string, title: string): Promise<Worktree> {
  const id = randomBytes(3).toString('hex')
  const name = `${slug(title)}-${id}`
  const branch = `claude/${name}`
  if (!BRANCH.test(branch)) throw new Error('could not make a safe branch name')
  const h = homes(repo, dataDir)
  const parent = existsSync(h.own) ? h.own : h.data
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const base = await baseOf(repo)
  const path = join(parent, name)
  const r = await git(repo, 'worktree', 'add', '--no-track', '-b', branch, path, base)
  if (!r.ok) throw new Error(r.reason)
  return { path: realpathSync(path), branch, base }
}

/** The worktree as a saved thread names it, or null when it is not one this app could have made for THIS project (its
 *  own .claude/worktrees or its hash folder, not another project's): a thread file can be edited, and its path becomes
 *  the folder every tool works in. A folder that is gone is still returned; see `view`. */
export function trusted(repo: string, dataDir: string, v: unknown): Worktree | null {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<Worktree>
  if (typeof o.path !== 'string' || typeof o.branch !== 'string' || typeof o.base !== 'string' || !isAbsolute(o.path)) return null
  const real = existsSync(o.path) ? realpathSync(o.path) : resolve(o.path)
  const h = homes(repo, dataDir)
  if (![h.own, h.data].some((home) => real !== home && isInside(home, real))) return null
  return { path: real, branch: o.branch.slice(0, 200), base: o.base.slice(0, 200), ...(o.shared === true ? { shared: true } : {}) }
}

// What the page shows: the branch is read from the folder, at most every few seconds and never waited for.
const heads = new Map<string, { at: number; branch: string; detached: boolean; busy: boolean }>()
function live(path: string): { branch: string; detached: boolean } | undefined {
  const hit = heads.get(path) ?? { at: 0, branch: '', detached: false, busy: false }
  heads.set(path, hit)
  if (!hit.busy && Date.now() - hit.at > 3000) {
    hit.busy = true
    void (async () => {
      const r = await git(path, 'rev-parse', '--abbrev-ref', 'HEAD')
      if (r.ok && r.stdout.trim() !== 'HEAD') Object.assign(hit, { branch: r.stdout.trim(), detached: false })
      else if (r.ok || existsSync(path)) {
        const s = await git(path, 'rev-parse', '--short', 'HEAD')
        if (s.ok) Object.assign(hit, { branch: s.stdout.trim(), detached: true })
      }
    })().finally(() => { hit.at = Date.now(); hit.busy = false })
  }
  return hit.branch ? hit : undefined
}

export function view(wt: Worktree) {
  const missing = !existsSync(wt.path)
  const head = missing ? undefined : live(wt.path)
  return { path: wt.path, name: basename(wt.path), branch: head?.branch ?? wt.branch, ...(head?.detached ? { detached: true } : {}), base: wt.base, ...(missing ? { missing: true } : {}), ...(wt.shared ? { shared: true } : {}) }
}

// Ignored folders that a build brings back; any other ignored file (.env, local notes, data) may be the only copy.
const REBUILDABLE = new Set(['node_modules', 'dist', 'build', '.next', 'target', '__pycache__', '.cache'])
const rebuildable = (entry: string) => entry.split('/').slice(0, entry.endsWith('/') ? undefined : -1).some((d) => REBUILDABLE.has(d))

/** Takes the worktree away: null when it is gone, else why not. A folder with uncommitted work, or with ignored files
 *  that are not plainly rebuildable (`ignored`: a few names), is kept unless `force`. The branch stays in the repository. */
export async function removeWorktree(repo: string, dataDir: string, wt: Worktree, force: boolean): Promise<null | { dirty: number; ignored?: string[] } | { error: string }> {
  const t = trusted(repo, dataDir, wt)
  if (!t || t.path === realpathOfExisting(repo)) return { error: 'This is not a worktree Flisk Code made, so it is not removed.' }
  if (existsSync(t.path)) {
    if (!force) {
      const s = await git(t.path, 'status', '--porcelain', '--ignored=matching', '--untracked-files=all')
      if (!s.ok) return { error: `Could not check the worktree for uncommitted changes: ${s.reason}` }
      const rows = s.stdout.split('\n').filter(Boolean)
      const ignored = rows.filter((r) => r.startsWith('!! ')).map((r) => r.slice(3)).filter((p) => !rebuildable(p))
      const n = rows.filter((r) => !r.startsWith('!! ')).length + ignored.length
      if (n) return { dirty: n, ...(ignored.length ? { ignored: ignored.slice(0, 5) } : {}) }
    }
    const r = await git(repo, 'worktree', 'remove', ...(force ? ['--force'] : []), '--', t.path)
    if (!r.ok) return { error: r.reason }
  }
  await git(repo, 'worktree', 'prune')
  return null
}

/** Opens the folder in the system's file manager. Only ever a path from `trusted`. */
export function openFolder(path: string): void {
  const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [path], { stdio: 'ignore', detached: true })
  child.on('error', () => {})
  child.unref()
}
