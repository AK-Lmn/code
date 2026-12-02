// flisk-code launcher: starts the chat server on 127.0.0.1 with a per-launch port.
// The bearer token from start() is never printed or logged. The browser opens only with --open.
import { start } from '../app/server/index'
import { parseArgs, USAGE } from './args'

function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? ['open', url] : process.platform === 'linux' ? ['xdg-open', url] : null
  if (cmd === null) {
    console.log(`open ${url} in a browser`)
    return
  }
  try {
    Bun.spawn(cmd, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
  } catch {
    console.log(`could not open a browser; open ${url} yourself`)
  }
}

function main(argv: string[]): void {
  const parsed = parseArgs(argv)
  if (!parsed.ok) {
    console.error(parsed.error)
    console.error(USAGE)
    process.exit(2)
  }
  if (parsed.args.help) {
    console.log(USAGE)
    return
  }
  const { port, open } = parsed.args
  // start() returns { server, token, url }. Only url is used here; token stays in memory.
  const s = start(port)
  const url = s.url
  console.log(`flisk-code listening on ${url}`)
  console.log(`open ${url}/ in your browser to continue`)
  if (open) openBrowser(`${url}/`)
  const stop = () => {
    s.server.stop(true)
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

if (import.meta.main) main(Bun.argv.slice(2))
