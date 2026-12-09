// Pull requests of a task, for the PR icon in the task list and the task details. The task's branch is the project's
// current branch (tasks work in the project's checkout): `gh pr list --head <branch>` finds its pull requests. Pull
// request links the task itself printed are looked up with `gh pr view`. Answers come from a cache and are filled in
// the background, so a request never waits on gh; the page asks again every few seconds. A missing or logged-out gh
// fails quietly: links the task printed still show, without a state.
import { spawn } from 'node:child_process'
import { childEnv } from '../../packages/core/src/env'

export interface PullRequest {
  url: string
  number?: number
  state?: 'open' | 'merged' | 'closed'
  title?: string
}

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g
const PR_ONE = new RegExp(`^${PR_URL.source}$`)
const FIELDS = 'url,number,state,title'
const TRUNK = new Set(['main', 'master', 'HEAD', ''])

function run(bin: string, args: string[], cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const child = spawn(bin, args, { cwd, env: childEnv(process.env), stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000 })
      let out = ''
      child.stdout.on('data', (d) => { if (out.length < 200_000) out += d })
      child.on('error', () => resolve(null))
      child.on('close', (code) => resolve(code === 0 ? out : null))
    } catch {
      resolve(null)
    }
  })
}

function parse(v: unknown): PullRequest | null {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  if (typeof o.url !== 'string' || !PR_ONE.test(o.url)) return null
  const state = typeof o.state === 'string' ? o.state.toLowerCase() : ''
  return {
    url: o.url,
    ...(typeof o.number === 'number' ? { number: o.number } : {}),
    ...(state === 'open' || state === 'merged' || state === 'closed' ? { state } : {}),
    ...(typeof o.title === 'string' ? { title: o.title.slice(0, 200) } : {}),
  }
}

export function createPullRequests(o: { repo: string; gh?: string; git?: string; ttlMs?: number }) {
  const gh = o.gh ?? 'gh'
  const ttl = o.ttlMs ?? 60_000
  const cache = new Map<string, { at: number; value: PullRequest[]; busy: boolean }>()
  const seen = new Map<string, { n: number; urls: string[] }>() // per task: links printed so far

  // The cached answer. A stale or missing one starts a refresh; a failure keeps the old answer.
  function cached(key: string, load: () => Promise<PullRequest[] | null>): PullRequest[] {
    const hit = cache.get(key) ?? { at: 0, value: [], busy: false }
    cache.set(key, hit)
    if (!hit.busy && Date.now() - hit.at > ttl) {
      hit.busy = true
      void load().then((v) => { if (v) hit.value = v }).catch(() => {}).finally(() => { hit.at = Date.now(); hit.busy = false })
    }
    return hit.value
  }
  const list = (out: string | null) => (out === null ? null : (JSON.parse(out) as unknown[]).map(parse).filter((p): p is PullRequest => p !== null))

  function branch(): string {
    const b = cached('branch', async () => {
      const out = await run(o.git ?? 'git', ['rev-parse', '--abbrev-ref', 'HEAD'], o.repo)
      return out === null ? null : [{ url: `branch:${out.trim()}` }]
    })[0]?.url.slice(7) ?? ''
    return TRUNK.has(b) ? '' : b
  }

  return {
    /** The pull requests of a task: those of the project's branch and the links the task printed. */
    for(taskId: string, messages: readonly { role: string; content: string }[]): PullRequest[] {
      let s = seen.get(taskId)
      if (!s || s.n !== messages.length) {
        const urls = new Set<string>()
        for (const m of messages) if (m.role !== 'user') for (const u of String(m.content).match(PR_URL) ?? []) urls.add(u)
        s = { n: messages.length, urls: [...urls].slice(-10) }
        seen.set(taskId, s)
      }
      const b = branch()
      const found = b ? cached(`head:${b}`, async () => list(await run(gh, ['pr', 'list', '--head', b, '--state', 'all', '--limit', '5', '--json', FIELDS], o.repo))) : []
      const out = new Map<string, PullRequest>()
      for (const p of found) out.set(p.url, p)
      for (const url of s.urls) {
        const [p] = cached(`url:${url}`, async () => list(`[${(await run(gh, ['pr', 'view', url, '--json', FIELDS], o.repo)) ?? 'null'}]`))
        if (!out.has(url)) out.set(url, p ?? { url, number: Number(url.split('/').pop()) })
      }
      return [...out.values()]
    },
  }
}
