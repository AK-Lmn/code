// Runs the person's own, unmodified `claude` as a coding agent in the project (ADR-125). Every tool call is judged
// by claude-code.ts and, for writes and commands, waits on an approval card. The run is killed as soon as it stops
// looking like what was asked for. This module never reads Claude's credentials and never runs its login.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { checkInit, claudeArgs, claudeEnv, decide, hookSettings, INIT_MODE, readDefinition, toolLine, versionAtLeast, type Where } from '../../packages/core/src/claude-code'
import { appendDecision, beginWrite, heldWrites, settleWrite } from '../../packages/core/src/journal'
import { isInside, realpathOfExisting } from '../../packages/core/src/paths'
import type { ToolCall } from '../../packages/core/src/provider'
import { redact } from '../../packages/core/src/redact'
import type { Message } from '../../packages/core/src/session'
import { startHookServer, type HookDecision, type HookServer } from './agent-hook'
import { CARD_MAX_CHARS } from './approval'

export const RUN_TIMEOUT_MS = 30 * 60 * 1000
const PREFLIGHT_TIMEOUT_MS = 60_000
const KILL_GRACE_MS = 3_000
const MAX_LINE_CHARS = 20_000_000
const NO_HOOKS = 'Claude Code did not load the approval hooks, so it was stopped. Check for managed settings that turn hooks off'

/** A failure with a sentence that is safe to show: no token, no credential, no raw program output beyond a result line. */
export class AgentError extends Error {
  readonly hint: string
  constructor(hint: string) {
    super(`claude-local: ${hint}`)
    this.name = 'AgentError'
    this.hint = hint
  }
}

export interface ClaudeTurn {
  taskId: string
  /** Claude Code's session for this task. `started` turns true once Claude has answered in it. */
  session: { id: string; started: boolean }
  prompt: string
  say(message: Message): void
  /** 'auto' means Autopilot answered the approval step itself (ADR-126). */
  approve(call: ToolCall, gone: AbortSignal): Promise<boolean | 'auto'>
  /** Aborted by the Stop button. */
  signal: AbortSignal
}

export interface ClaudeOpts {
  /** The connector file (app/connectors/claude-local.json). */
  definition: unknown
  root: string
  dataDir: string
  /** Where PATH and HOME come from. Only an allow-list reaches claude. */
  env: Record<string, string | undefined>
  /** The program to run. Defaults to `claude` found on PATH, never inside the project. */
  bin?: string
  timeoutMs?: number
  knownKeys?: () => readonly string[]
}

type Event = Record<string, any>

export function createClaudeAgent(o: ClaudeOpts) {
  const definition = readDefinition(o.definition)
  const children = new Set<ChildProcess>()
  const openPaths = new Map<string, string>() // real path -> journal key of a write that has not reported back
  let hooks: HookServer | null = null

  const home = o.env.HOME ?? homedir()
  const searchPath = (): string => {
    const dirs = [...(o.env.PATH ?? '').split(delimiter), join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global/bin')]
    const root = realpathOfExisting(o.root)
    // Relative entries and the project's own folders could hand us a program the project ships.
    return [...new Set(dirs.filter((d) => isAbsolute(d) && !isInside(root, safeReal(d))))].join(delimiter)
  }
  const safeReal = (p: string): string => {
    try {
      return realpathOfExisting(p)
    } catch {
      return p
    }
  }
  const locate = (): string | null => o.bin ?? Bun.which('claude', { PATH: searchPath() })

  const signalGroup = (child: ChildProcess, signal: NodeJS.Signals) => {
    if (child.pid === undefined) return
    try {
      process.kill(-child.pid, signal)
    } catch {
      /* the group is already gone */
    }
  }
  // SIGTERM first: Claude Code then stops its own running commands.
  const kill = (child: ChildProcess) => {
    signalGroup(child, 'SIGTERM')
    setTimeout(() => signalGroup(child, 'SIGKILL'), KILL_GRACE_MS).unref()
  }
  const killAllNow = () => {
    for (const child of children) signalGroup(child, 'SIGKILL')
  }
  process.on('exit', killAllNow)

  /** Starts one claude process. `onLine` may return a reason to stop it. */
  function launch(bin: string, args: string[], env: Record<string, string>, input: string, onLine: (line: string) => string | null, signal: AbortSignal, ms: number, cwd = o.root) {
    return new Promise<{ code: number | null; failure: string | null }>((done) => {
      let failure: string | null = null
      let buffer = ''
      const child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], detached: true })
      children.add(child)
      const stop = (reason: string) => {
        if (failure !== null) return
        failure = reason
        kill(child)
      }
      const timer = setTimeout(() => stop('it ran out of time'), ms)
      const onAbort = () => stop('stopped')
      signal.addEventListener('abort', onAbort)
      const finish = (code: number | null) => {
        if (!children.delete(child)) return
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        signalGroup(child, 'SIGTERM') // whatever a command left behind in the same group
        child.stdout?.destroy()
        done({ code, failure })
      }
      const feed = (line: string) => {
        if (failure !== null || line.trim() === '') return
        try {
          const reason = onLine(line)
          if (reason !== null) stop(reason)
        } catch {
          stop('its output could not be handled')
        }
      }
      child.stdout!.setEncoding('utf8')
      child.stdout!.on('data', (chunk: string) => {
        buffer += chunk
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        lines.forEach(feed)
        if (buffer.length > MAX_LINE_CHARS) stop('it printed a line that is too long')
      })
      child.stdin!.on('error', () => undefined)
      child.stdin!.end(input)
      child.on('error', () => {
        failure ??= 'it could not be started'
        finish(null)
      })
      // 'close' comes after the last of stdout. A leftover grandchild can hold the pipe open, so 'exit' has a deadline.
      child.on('close', (code) => {
        feed(buffer)
        finish(code)
      })
      child.on('exit', (code) => setTimeout(() => finish(code), KILL_GRACE_MS).unref())
      if (signal.aborted) onAbort()
    })
  }

  const eventOf = (line: string): Event | null => {
    try {
      const v = JSON.parse(line)
      return v !== null && typeof v === 'object' ? v : null
    } catch {
      return null
    }
  }

  // Version and sign-in, checked before any prompt is sent. Only two fields of the status are read. These two commands
  // take no --restricted, so they run outside the project: its settings files must not be loaded.
  async function checkProgram(bin: string, cwd: string, signal: AbortSignal): Promise<{ version: string; auth: string }> {
    const ask = async (args: string[]) => {
      const lines: string[] = []
      const r = await launch(bin, args, claudeEnv(o.env, searchPath()), '', (l) => (lines.push(l), null), signal, PREFLIGHT_TIMEOUT_MS, cwd)
      return { ...r, text: lines.join('\n') }
    }
    const version = (await ask(['--version'])).text.trim().split(' ')[0] ?? ''
    if (!versionAtLeast(version, definition.minVersion)) {
      throw new AgentError(`Claude Code ${definition.minVersion} or later is needed (found ${version.slice(0, 20) || 'none'}). Update it, then try again.`)
    }
    const status: Event | null = eventOf((await ask(['auth', 'status', '--json'])).text)
    if (!status) throw new AgentError('Could not check the Claude sign-in. Run claude auth status in a terminal.')
    if (status.loggedIn !== true) throw new AgentError(`Claude Code is not signed in on this computer. Run ${definition.signIn} in a terminal, then try again.`)
    const method = String(status.authMethod ?? '')
    return { version, auth: /^[\w. -]{1,40}$/.test(method) ? method : 'unknown' }
  }

  function checkRoot(): void {
    const root = realpathSync(o.root)
    if ([home, homedir()].some((h) => isInside(root, safeReal(h)))) {
      throw new AgentError('Claude (this computer) does not run with your home folder, or a folder above it, as the project. Choose a project folder.')
    }
    if (isInside(root, safeReal(o.dataDir))) throw new AgentError('The Flisk Code data folder is inside the project. Choose another project folder.')
  }

  // Settings that fail validation are dropped silently, hooks and all. So the same command line is first run with a
  // prompt the hook blocks: no request is sent to the model unless the hooks are missing, and then it is stopped.
  async function preflight(bin: string, server: HookServer, settingsPath: string, model: string, t: ClaudeTurn): Promise<void> {
    const token = randomBytes(32).toString('hex')
    let hooked = false
    let checked = false
    const off = server.register(token, {
      prompt: () => {
        hooked = true
        return 'flisk-code preflight'
      },
      pre: async () => ({ decision: 'deny', reason: 'preflight' }),
    })
    try {
      const args = claudeArgs({ model, settingsPath, sessionId: randomUUID(), resume: false })
      const r = await launch(bin, args, claudeEnv(o.env, searchPath(), token), 'preflight', (line) => {
        const ev = eventOf(line)
        if (ev?.type === 'assistant' && !hooked) return NO_HOOKS
        if (ev?.type === 'result' && ev.num_turns !== 0) return NO_HOOKS
        if (ev?.type !== 'system' || ev.subtype !== 'init') return null
        checked = true
        return hooked ? checkInit(ev) : NO_HOOKS
      }, t.signal, PREFLIGHT_TIMEOUT_MS)
      if (t.signal.aborted) return
      if (r.failure !== null) throw new AgentError(`${r.failure}.`)
      if (!hooked || !checked) throw new AgentError(`${NO_HOOKS}.`)
    } finally {
      off()
    }
  }

  async function work(bin: string, server: HookServer, settingsPath: string, model: string, t: ClaudeTurn, info: { version: string; auth: string }): Promise<string> {
    const where: Where = { root: o.root, dataDir: o.dataDir, maxChars: CARD_MAX_CHARS }
    const clean = (s: string) => redact(s, o.knownKeys?.() ?? [])
    const token = randomBytes(32).toString('hex')
    const sessionId = t.session.id
    const over = new AbortController()
    const seen = new Set<string>()
    const allowed = new Set<string>()
    const uses = new Map<string, { name: string; input: unknown }>()
    const refusals = new Map<string, string>()
    const writes = new Map<string, { path: string; key: string }>()
    let hooked = false
    let started = false
    let result: Event | null = null
    let lastText = ''
    let unapproved = false
    let acted = false // an approved write or command: something in the project may have changed
    const resumed = t.session.started

    const log = (tool: string, id: string, decision: string, detail: string, auto = false) =>
      appendDecision(o.dataDir, 'claude-tool', { task: t.taskId, tool, call: id, decision, detail: clean(detail).slice(0, 500), ...(auto ? { auto } : {}) })

    const settle = (id: string) => {
      const w = writes.get(id)
      if (!w) return
      writes.delete(id)
      openPaths.delete(w.path)
      try {
        settleWrite(o.dataDir, w.key)
      } catch {
        log('journal', id, 'error', 'could not record the result of a write')
      }
    }

    async function pre(body: Record<string, unknown>, gone: AbortSignal): Promise<HookDecision> {
      const id = String(body.tool_use_id ?? '')
      const tool = String(body.tool_name ?? '').slice(0, 60)
      const no = (reason: string): HookDecision => {
        refusals.set(id, reason)
        log(tool, id.slice(0, 128), 'deny', reason)
        return { decision: 'deny', reason }
      }
      if (over.signal.aborted) return no('the run is over')
      if (body.session_id !== sessionId || body.permission_mode !== INIT_MODE) return no('this request is not from the run that was started')
      if (!/^[\w-]{1,128}$/.test(id) || seen.has(id)) return no('missing or repeated tool call id')
      seen.add(id)
      let v = decide(tool, body.tool_input, where)
      if (v.kind === 'deny') return no(v.reason)
      let auto = false
      if (v.kind === 'card') {
        const left = AbortSignal.any([gone, over.signal, t.signal])
        const args = tool === 'Bash' ? { ...v.args, cwd: String(body.cwd ?? o.root) } : v.args
        const yes = await t.approve({ id, name: tool, args }, left)
        if (left.aborted) return no('nobody is waiting for this call any more')
        if (!yes) return no('the person did not approve it, or the approval expired')
        const path = v.write?.path
        for (let i = 0; path && openPaths.has(path) && i < 60; i++) await Bun.sleep(50)
        if (path && openPaths.has(path)) return no('another change to this file is still running; try again')
        // The project may have changed while the card waited.
        const again = decide(tool, body.tool_input, where)
        if (again.kind !== 'card' || again.target !== v.target || left.aborted) return no('the target changed while the approval waited')
        v = again
        auto = yes === 'auto'
        acted = true
        if (v.write) {
          const key = `${t.taskId}:${id}`
          beginWrite(o.dataDir, key, v.write.path, v.write.after)
          heldWrites.add(key)
          openPaths.set(v.write.path, key)
          writes.set(id, { path: v.write.path, key })
        }
      }
      allowed.add(id)
      log(tool, id, 'allow', v.target, auto)
      return { decision: 'allow', reason: 'allowed by Flisk Code' }
    }

    function onLine(line: string): string | null {
      const ev = eventOf(line)
      if (!ev) return null
      if (ev.type === 'system' && ev.subtype === 'init') {
        if (!hooked) return NO_HOOKS
        const problem = checkInit(ev)
        if (problem) return problem
        started = true
        const source = String(ev.apiKeySource ?? 'none').slice(0, 40)
        const auth = source === 'none' ? `signed in with ${info.auth}` : `using an API key (${source}), which is billed to that key`
        if (!t.session.started) {
          t.say({ role: 'assistant', content: `Claude Code ${info.version} on this computer, ${auth}. What it reads in this project goes to Anthropic under your own account.` })
        }
        return null
      }
      if (ev.type === 'system' && ev.subtype === 'permission_denied') settle(String(ev.tool_use_id))
      if (ev.type === 'result') result = ev
      if (ev.type !== 'assistant' && ev.type !== 'user') return null
      if (!started) return 'Claude Code answered before it reported its tools'
      for (const block of Array.isArray(ev.message?.content) ? (ev.message.content as Event[]) : []) {
        if (ev.type === 'assistant') {
          t.session.started = true
          if (block.type === 'text' && String(block.text).trim() !== '') {
            lastText = clean(String(block.text))
            t.say({ role: 'assistant', content: lastText })
          }
          if (block.type === 'tool_use') uses.set(String(block.id), { name: String(block.name), input: block.input })
        } else if (block.type === 'tool_result') {
          const id = String(block.tool_use_id)
          const use = uses.get(id)
          const ran = block.is_error !== true
          // Input errors and deny rules never call the hook, but they always fail. A success without an allow is not ours.
          if (ran && !allowed.has(id) && use?.name !== 'EndConversation') {
            unapproved = true
            return 'a tool ran without an approval from Flisk Code'
          }
          settle(id)
          // Without an allow the call never ran. With one it ran and failed.
          const refused = ran || allowed.has(id) ? undefined : (refusals.get(id) ?? 'Claude Code did not run it')
          const failed = !ran && refused === undefined ? ' Failed' : ''
          if (use && use.name !== 'EndConversation') t.say({ role: 'tool', content: clean(toolLine(use.name, use.input, o.root, refused)) + failed })
        }
      }
      return null
    }

    const off = server.register(token, {
      prompt: (body) => {
        if (body.session_id !== sessionId) return 'unknown session'
        hooked = true
        return null
      },
      pre,
    })
    let end: { code: number | null; failure: string | null }
    try {
      const args = claudeArgs({ model, settingsPath, sessionId, resume: resumed })
      end = await launch(bin, args, claudeEnv(o.env, searchPath(), token), t.prompt, onLine, t.signal, o.timeoutMs ?? RUN_TIMEOUT_MS)
    } finally {
      over.abort()
      off()
      for (const id of [...writes.keys()]) settle(id)
      // A session Claude never answered in may or may not exist on disk; a fresh id is safe either way.
      if (!t.session.started) t.session.id = randomUUID()
    }

    const r = result as Event | null
    const said = clean(String(r?.result ?? '')).slice(0, 2000)
    let problem: string | null = end.failure
    if (problem === null && !r) problem = `Claude Code ended without an answer (exit ${end.code})`
    // A blocked prompt is reported as a success with no turns.
    else if (problem === null && r && (r.num_turns === 0 || r.is_error === true || r.subtype !== 'success')) problem = `Claude Code failed: ${said || String(r.subtype)}`
    if (problem === null) {
      if (said !== '' && said !== lastText.slice(0, 2000)) t.say({ role: 'assistant', content: said })
      return lastText || said
    }
    const stopped = t.signal.aborted
    // Nothing ran: fail the turn, so the message goes back to the composer and is not part of Claude's session either.
    if (!stopped && !unapproved && allowed.size === 0) {
      if (!resumed) Object.assign(t.session, { id: randomUUID(), started: false })
      throw new AgentError(`${problem}.`)
    }
    const note = `${stopped ? 'Stopped by you.' : `Claude stopped: ${problem}.`}${acted ? ' Anything already changed stays; Undo restores edited files, not what commands did.' : ''}`
    t.say({ role: 'assistant', content: note })
    return note
  }

  async function run(model: string, t: ClaudeTurn): Promise<string> {
    if (process.platform === 'win32') throw new AgentError('Claude (this computer) runs on macOS and Linux only.')
    if (!definition.models.includes(model)) throw new AgentError(`Choose one of: ${definition.models.join(', ')}.`)
    checkRoot()
    const bin = locate()
    if (!bin) throw new AgentError(`Claude Code is not installed on this computer. Install it, run ${definition.signIn}, then try again.`)
    const stopped = () => {
      t.say({ role: 'assistant', content: 'Stopped by you.' })
      return 'Stopped by you.'
    }
    const settingsDir = join(o.dataDir, 'claude-agent')
    mkdirSync(settingsDir, { recursive: true, mode: 0o700 })
    const info = await checkProgram(bin, settingsDir, t.signal).catch((e) => {
      if (t.signal.aborted) return null
      throw e
    })
    if (!info) return stopped()
    hooks ??= startHookServer()
    const settingsPath = join(settingsDir, `${randomUUID()}.json`)
    writeFileSync(settingsPath, JSON.stringify(hookSettings(hooks.port)), { mode: 0o600 })
    try {
      await preflight(bin, hooks, settingsPath, model, t)
      if (t.signal.aborted) return stopped()
      return await work(bin, hooks, settingsPath, model, t, info)
    } finally {
      rmSync(settingsPath, { force: true })
    }
  }

  return {
    models: definition.models,
    installed: () => locate() !== null,
    run,
    /** Stops every claude process this server started, then the hook listener. */
    async shutdown(): Promise<void> {
      for (const child of children) kill(child)
      for (let i = 0; children.size > 0 && i < 60; i++) await Bun.sleep(50)
      killAllNow()
      process.off('exit', killAllNow)
      hooks?.stop()
      hooks = null
    },
  }
}

export type ClaudeAgent = ReturnType<typeof createClaudeAgent>
