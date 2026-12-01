// Loopback request guard: exact Host, exact Origin (if present), per-launch token.
import { timingSafeEqual } from 'node:crypto'

export interface GuardOpts { port: number; token: string }

function eq(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function guard(req: Request, o: GuardOpts): Response | null {
  const host = req.headers.get('host') ?? ''
  if (host !== `127.0.0.1:${o.port}`) return new Response('bad host', { status: 403 })
  const origin = req.headers.get('origin')
  if (origin !== null && origin !== `http://127.0.0.1:${o.port}`) return new Response('bad origin', { status: 403 })
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ') || !eq(auth.slice(7), o.token)) return new Response('no token', { status: 403 })
  return null
}
