// git_read adapter (ADR-116, plan section 10). Thin wrapper over git.ts gitRead: the closed argv builder,
// the forced -c guard and the config refusal all stay in git.ts. The result shape is returned unchanged.
import { isAbsolute } from 'node:path'
import { gitRead, type GitReadResult, type ReadCall } from '../git'

export interface GitReadOptions {
  repo: string
  timeoutMs?: number
  run?: typeof gitRead // injected in tests; defaults to the real git.ts gitRead
}

export async function gitReadTool(call: ReadCall, opts: GitReadOptions): Promise<GitReadResult> {
  if (!isAbsolute(opts.repo)) return { ok: false, reason: 'repo root must be absolute', sensitive: [] }
  const run = opts.run ?? gitRead
  return run(opts.repo, call, opts.timeoutMs)
}
