import { randomBytes } from 'node:crypto'
import { guard } from './guard'

export function start(port = 0) {
  const token = randomBytes(24).toString('hex')
  const opts = { port, token }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    fetch(req) {
      const denied = guard(req, opts)
      if (denied) return denied
      return new Response('ok', { headers: { 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'; frame-ancestors 'none'; img-src 'self'" } })
    },
  })
  opts.port = server.port as number
  return { server, token, url: `http://127.0.0.1:${server.port}` }
}

if (import.meta.main) {
  const s = start(7777)
  console.log(`flisk-code on ${s.url}  token: ${s.token}`)
}
