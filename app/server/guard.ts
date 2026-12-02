// Loopback request guard (ADR-121 D1-D2): exact Host, exact Origin, Fetch-Metadata on mutations, per-launch token.
import { timingSafeEqual } from 'node:crypto'

export interface GuardOpts {
  port: number
  token: string
  /** True when the request carries a valid fc_session cookie (ADR-121 D3). */
  session?: (req: Request) => boolean
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const SAFE_FETCH_SITE = new Set(['same-origin', 'none'])

function eq(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

// Exact, case-sensitive matches: no trailing dot, no uppercase, no other name or port.
const hosts = (port: number) => [`127.0.0.1:${port}`, `localhost:${port}`]
const origins = (port: number) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`]

export function guard(req: Request, o: GuardOpts): Response | null {
  const host = req.headers.get('host') ?? ''
  if (!hosts(o.port).includes(host)) return new Response('bad host', { status: 403 })
  const origin = req.headers.get('origin')
  if (MUTATING.has(req.method)) {
    if (origin === null) return new Response('origin required', { status: 403 })
    const site = req.headers.get('sec-fetch-site')
    if (site !== null && !SAFE_FETCH_SITE.has(site)) return new Response('cross-site', { status: 403 })
  }
  if (origin !== null && !origins(o.port).includes(origin)) return new Response('bad origin', { status: 403 })
  const auth = req.headers.get('authorization') ?? ''
  const bearerOk = auth.startsWith('Bearer ') && eq(auth.slice(7), o.token)
  if (!bearerOk && o.session?.(req) !== true) return new Response('no token', { status: 403 })
  return null
}

// Host and Origin only, no token. Used for static UI files, which hold no secrets and which a browser
// navigation or <script> tag cannot send a bearer token for. API routes still go through guard().
export function publicGuard(req: Request, port: number): Response | null {
  if (!hosts(port).includes(req.headers.get('host') ?? '')) return new Response('bad host', { status: 403 })
  const origin = req.headers.get('origin')
  if (origin !== null && !origins(port).includes(origin)) return new Response('bad origin', { status: 403 })
  return null
}
