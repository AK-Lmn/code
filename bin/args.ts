// Pure argument parsing for the flisk-code launcher. No I/O, no process access.

export interface LaunchArgs {
  /** 0 asks the OS for a free ephemeral port on every launch. */
  port: number
  /** Open the browser at the launch URL. Off unless --open is passed. */
  open: boolean
  help: boolean
}

export type ParseResult = { ok: true; args: LaunchArgs } | { ok: false; error: string }

export const USAGE = `usage: flisk-code [--port <0-65535>] [--open] [--help]

  --port <n>   bind 127.0.0.1 on port n; 0 (default) picks a free port per launch
  --open       open the launch URL in the default browser
  --help       print this message`

const PORT_RE = /^(0|[1-9]\d{0,4})$/

function parsePort(raw: string | undefined): ParseResult {
  if (raw === undefined || raw === '') return { ok: false, error: '--port needs a value' }
  if (!PORT_RE.test(raw) || Number(raw) > 65535) {
    return { ok: false, error: `invalid port: ${raw} (expected 0-65535)` }
  }
  return { ok: true, args: { port: Number(raw), open: false, help: false } }
}

/** Parses launcher argv (without the runtime and script entries). Unknown flags and stray words are errors. */
export function parseArgs(argv: readonly string[]): ParseResult {
  const out: LaunchArgs = { port: 0, open: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--open') out.open = true
    else if (arg === '--help' || arg === '-h') out.help = true
    else if (arg === '--port') {
      const next = argv[i + 1]
      if (next !== undefined && next.startsWith('--')) return { ok: false, error: '--port needs a value' }
      const r = parsePort(next)
      if (!r.ok) return r
      out.port = r.args.port
      i++
    } else if (arg.startsWith('--port=')) {
      const r = parsePort(arg.slice('--port='.length))
      if (!r.ok) return r
      out.port = r.args.port
    } else {
      return { ok: false, error: `unexpected argument: ${arg}` }
    }
  }
  return { ok: true, args: out }
}
