// The listener Claude Code's hooks call (ADR-125). It is separate from the app origin, because a hook sends no
// Origin and no cookie. Each run has its own random token. The listener can only ask: approvals are still minted and
// decided on the approval origin, which this module cannot reach. Approved Bash can see the token, so nothing here
// may ever treat a request as an approval.
export interface HookDecision {
  decision: 'allow' | 'deny'
  reason: string
}

export interface HookRun {
  /** PreToolUse. `gone` aborts when Claude Code stops waiting for the answer. */
  pre(body: Record<string, unknown>, gone: AbortSignal): Promise<HookDecision>
  /** UserPromptSubmit. A returned string blocks the prompt. */
  prompt(body: Record<string, unknown>): string | null
}

const refuse = (status: number) => new Response('refused', { status })

export function startHookServer() {
  const runs = new Map<string, HookRun>()
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req, srv) {
      // A PreToolUse request waits for a person. Bun must not close it as idle.
      srv.timeout(req, 0)
      if (req.headers.get('host') !== `127.0.0.1:${srv.port}`) return refuse(403)
      if (req.headers.has('origin')) return refuse(403) // a web page; the hook client sends none
      const auth = req.headers.get('authorization') ?? ''
      const run = auth.startsWith('Bearer ') ? runs.get(auth.slice(7)) : undefined
      if (!run) return refuse(403)
      if (req.method !== 'POST') return refuse(405)
      const body: unknown = await req.json().catch(() => null)
      if (body === null || typeof body !== 'object') return refuse(400)
      const { pathname } = new URL(req.url)
      if (pathname === '/prompt') {
        const reason = run.prompt(body as Record<string, unknown>)
        return Response.json(reason === null ? {} : { decision: 'block', reason })
      }
      if (pathname !== '/pre') return refuse(404)
      // Always an explicit allow or deny: an empty reply means "no decision" and lets some calls run.
      let d: HookDecision
      try {
        d = await run.pre(body as Record<string, unknown>, req.signal)
      } catch {
        d = { decision: 'deny', reason: 'Flisk Code could not check this call' }
      }
      return Response.json({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d.decision, permissionDecisionReason: d.reason } })
    },
  })
  return {
    port: server.port as number,
    register(token: string, run: HookRun): () => void {
      runs.set(token, run)
      return () => void runs.delete(token)
    },
    stop: () => void server.stop(true),
  }
}

export type HookServer = ReturnType<typeof startHookServer>
