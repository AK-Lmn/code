// run_command adapter (ADR-114, ADR-119). Wraps command.ts: argv only, shell:false, cwd fixed to the
// project root, a timeout and an output cap. The approval card is the control; this adapter adds no authority.
import { runCommand, validateCommand, type RunResult } from '../command'

export const DEFAULT_TIMEOUT_MS = 120_000
export const DEFAULT_OUTPUT_BYTES = 64 * 1024

export interface RunCommandInput {
  argv: string[]
  cwd?: string
}

export interface RunCommandOptions {
  root: string
  signal?: AbortSignal
  timeoutMs?: number
  maxOutputBytes?: number
  source?: Record<string, string | undefined>
  run?: typeof runCommand // injected in tests; defaults to the real spawn
}

export type RunCommandResult =
  | {
      ok: true
      code: number | null
      signal: string | null
      timedOut: boolean
      cancelled: boolean
      stdout: string
      stderr: string
      truncated: boolean
    }
  | { ok: false; reason: string }

// Caps text at max UTF-8 bytes. A multibyte character cut at the edge becomes one replacement character.
export function capText(text: string, max: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= max) return { text, truncated: false }
  return { text: buf.subarray(0, max).toString('utf8').replace(/�$/, ''), truncated: true }
}

export async function runCommandTool(input: RunCommandInput, opts: RunCommandOptions): Promise<RunCommandResult> {
  const verdict = validateCommand(input.argv, opts.root, input.cwd)
  if (!verdict.ok) return { ok: false, reason: verdict.reason }

  const ctl = new AbortController()
  const forward = () => ctl.abort()
  let timedOut = false
  if (opts.signal?.aborted) ctl.abort()
  else opts.signal?.addEventListener('abort', forward, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    ctl.abort()
  }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)

  try {
    const run = opts.run ?? runCommand
    const r: RunResult = await run(input.argv, { root: opts.root, signal: ctl.signal, source: opts.source })
    const cap = opts.maxOutputBytes ?? DEFAULT_OUTPUT_BYTES
    const out = capText(r.stdout, cap)
    const err = capText(r.stderr, cap)
    return {
      ok: true,
      code: r.code,
      signal: r.signal,
      timedOut,
      cancelled: r.cancelled,
      stdout: out.text,
      stderr: err.text,
      truncated: out.truncated || err.truncated,
    }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) }
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', forward)
  }
}
