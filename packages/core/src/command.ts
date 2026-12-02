import { spawn } from 'node:child_process'
import { basename, isAbsolute, resolve } from 'node:path'
import { childEnv } from './env'

// run_command (ADR-114, ADR-119): argv array only, shell:false, cwd fixed to the project root,
// env allowlist, process-group kill on cancel. This is not a sandbox: an approved argv can still
// read same-user secrets (ADR-119 residual). The card is the only control on what runs.

export type Verdict = { ok: true } | { ok: false; reason: string }
export class CommandDenied extends Error {}

const deny = (reason: string): Verdict => ({ ok: false, reason })

// Shells run a string as code: denied by name, with or without flags.
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh'])
// Programs that exec another program from their argv: denied outright.
const WRAPPERS = new Set([
  'eval', 'exec', 'env', 'xargs', 'nohup', 'command', 'builtin', 'sudo', 'doas', 'su',
  'nice', 'timeout', 'stdbuf', 'time', 'busybox',
])
// Interpreters: inline-code flags are denied anywhere in argv (checked on argv, not intent).
const INTERPRETERS = new Set(['node', 'bun', 'deno', 'python', 'python3', 'ruby', 'perl', 'php', 'lua'])
const isInlineFlag = (a: string) => /^-[a-zA-Z]*[ceEpr]$/.test(a) || /^--(eval|print)(=|$)/.test(a)

// Pure check: no IO. The run_command contract from ADR-114 section 1-4.
export function validateCommand(argv: unknown, root: string, cwd?: string): Verdict {
  if (!isAbsolute(root)) return deny('project root must be absolute')
  if (cwd !== undefined && resolve(cwd) !== resolve(root)) return deny('cwd must be the project root')
  if (!Array.isArray(argv) || argv.length === 0) return deny('argv must be a non-empty array')
  if (!argv.every((a) => typeof a === 'string' && !a.includes('\0'))) return deny('argv must be strings without NUL')
  const [prog, ...args] = argv as string[]
  if (prog === '') return deny('empty program name')
  const name = basename(prog)
  if (SHELLS.has(name) || WRAPPERS.has(name)) return deny(`${name} runs other programs`)
  if (name === 'deno' && args[0] === 'eval') return deny('deno eval runs inline code')
  if (INTERPRETERS.has(name) && args.some(isInlineFlag)) return deny(`${name} inline code flag`)
  return { ok: true }
}

export interface RunOptions {
  root: string
  signal?: AbortSignal
  source?: Record<string, string | undefined> // env source; defaults to process.env, filtered by childEnv
}
export interface RunResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
  cancelled: boolean
}

const MAX_OUTPUT = 1_000_000 // bytes kept per stream
const KILL_GRACE_MS = 2000

// Runs an approved argv. Rejects with CommandDenied before spawning if the argv fails validation.
export function runCommand(argv: string[], opts: RunOptions): Promise<RunResult> {
  const verdict = validateCommand(argv, opts.root)
  if (!verdict.ok) return Promise.reject(new CommandDenied(verdict.reason))
  return new Promise((done, fail) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: resolve(opts.root),
      env: childEnv(opts.source ?? process.env),
      shell: false,
      detached: true, // own process group, so cancel can kill grandchildren too
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let cancelled = false
    let killTimer: ReturnType<typeof setTimeout> | undefined
    const killGroup = (sig: NodeJS.Signals) => {
      if (child.pid === undefined) return
      try {
        process.kill(-child.pid, sig)
      } catch {
        // group already gone
      }
    }
    const onAbort = () => {
      cancelled = true
      killGroup('SIGTERM')
      killTimer = setTimeout(() => killGroup('SIGKILL'), KILL_GRACE_MS)
    }
    if (opts.signal?.aborted) onAbort()
    else opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (b: Buffer) => { if (stdout.length < MAX_OUTPUT) stdout += b.toString('utf8') })
    child.stderr.on('data', (b: Buffer) => { if (stderr.length < MAX_OUTPUT) stderr += b.toString('utf8') })
    child.on('error', (err) => {
      clearTimeout(killTimer)
      opts.signal?.removeEventListener('abort', onAbort)
      fail(err)
    })
    child.on('close', (code, signal) => {
      // Keep the SIGKILL fallback armed for grandchildren that outlived the leader; do not hold the loop open.
      killTimer?.unref?.()
      opts.signal?.removeEventListener('abort', onAbort)
      done({ code, signal, stdout, stderr, cancelled })
    })
  })
}
