// GET /api/git: the read-only Git panel data (plan v0.4 M1, section 10). The handler runs the Host, Origin
// and token guard from guard.ts first, then loads the panel through the git_read wrapper. Output is
// JSON only; the repo's own diff text is never sent, just paths, counts and the draft message.
// Dependencies are injected so tests can run without a real repo.
import { gitRead } from '../../packages/core/src/git'
import { loadGitPanel, type GitRead } from '../../packages/core/src/git-panel'
import { guard, type GuardOpts } from './guard'

export interface GitRouteDeps {
  /** Repository root. Defaults to the process working directory. */
  repo?: string
  /** Read function, defaulting to gitRead bound to repo. Tests pass a fake here. */
  read?: GitRead
}

const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
const json = (v: unknown, status = 200) => Response.json(v, { status, headers: HEADERS })

export async function handleGit(req: Request, guardOpts: GuardOpts, deps: GitRouteDeps = {}): Promise<Response> {
  const denied = guard(req, guardOpts)
  if (denied) return denied
  if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405)
  const repo = deps.repo ?? process.cwd()
  const read: GitRead = deps.read ?? ((call) => gitRead(repo, call))
  try {
    return json(await loadGitPanel(read))
  } catch {
    return json({ error: 'git panel unavailable' }, 500)
  }
}
