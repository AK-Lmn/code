// A stand-in for the `claude` program, for tests only: no network beyond the loopback hooks, no login, no model.
// It speaks the parts Flisk Code relies on, shaped like recorded 2.1.332 output: --version, auth status, the hook
// requests named in --settings, and stream-json events. FAKE_CLAUDE_DIR holds fake.json (behaviour) and calls.jsonl.
// The prompt on stdin is the script: JSON {"steps":[{"text"} | {"tool","input","skipHook"?,"parent"?,"batch"?,"open"?} | {"hang":true}]}.
// "batch" is the id of the reply that made the call. "open": true leaves the call without a result, still running.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'

const dir = process.env.FAKE_CLAUDE_DIR
const configFile = join(dir, 'fake.json')
const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}
const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)

if (args[0] === '--version') {
  console.log(`${config.version ?? '2.1.332'} (Claude Code)`)
  process.exit(0)
}
if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: config.loggedIn ?? true, authMethod: 'claude.ai', apiProvider: 'firstParty' }))
  process.exit(0)
}

const prompt = await new Response(Bun.stdin.stream()).text()
const settings = JSON.parse(readFileSync(flag('--settings'), 'utf8'))
const session = flag('--session-id') ?? flag('--resume')
const mode = flag('--permission-mode') === 'manual' ? 'default' : flag('--permission-mode')
appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify({ args, env: Object.keys(process.env).sort(), prompt, pid: process.pid })}\n`)

// Returns null when the hook failed: with onFailure "block" the call is then refused.
async function hook(event, body) {
  const h = settings.hooks[event][0].hooks[0]
  try {
    const res = await fetch(h.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: h.headers.Authorization.replace('$FLISK_HOOK_TOKEN', process.env.FLISK_HOOK_TOKEN) },
      body: JSON.stringify({ hook_event_name: event, session_id: session, permission_mode: mode, cwd: process.cwd(), ...body }),
    })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

const submitted = config.noHooks ? {} : await hook('UserPromptSubmit', { prompt })
emit({
  type: 'system', subtype: 'init', cwd: process.cwd(), session_id: session, tools: flag('--tools').split(','), mcp_servers: [],
  permissionMode: mode, apiKeySource: 'none', plugins: [{ name: 'x', path: 'builtin', source: 'x@builtin' }], ...config.init,
})
if (submitted === null || submitted.decision === 'block') {
  emit({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, result: 'UserPromptSubmit operation blocked by hook' })
  process.exit(0)
}

const run = (tool, input) => {
  if (tool === 'Write') {
    mkdirSync(dirname(input.file_path), { recursive: true })
    writeFileSync(input.file_path, input.content)
  }
  if (tool === 'Edit') writeFileSync(input.file_path, readFileSync(input.file_path, 'utf8').replace(input.old_string, input.new_string))
  if (tool === 'Read') return readFileSync(input.file_path, 'utf8')
  if (tool === 'Bash') return execFileSync('/bin/sh', ['-c', input.command], { encoding: 'utf8' })
  return 'ok'
}

let n = 0
let last = 'done'
for (const step of JSON.parse(prompt.slice(prompt.indexOf('{'))).steps) {
  if (step.hang) await new Promise(() => setInterval(() => undefined, 1000))
  if (step.text) {
    last = step.text
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: step.text }] } })
    continue
  }
  const id = `toolu_${process.pid}_${++n}`
  const from = step.parent ? { parent_tool_use_id: step.parent } : {}
  emit({ type: 'assistant', ...from, message: { ...(step.batch ? { id: step.batch } : {}), content: [{ type: 'tool_use', id, name: step.tool, input: step.input }] } })
  let allowed = step.skipHook === true
  let reason = 'blocked'
  if (!allowed) {
    const reply = await hook('PreToolUse', { tool_name: step.tool, tool_input: step.input, tool_use_id: id })
    allowed = reply?.hookSpecificOutput?.permissionDecision === 'allow'
    reason = reply?.hookSpecificOutput?.permissionDecisionReason ?? reason
  }
  if (step.open) continue
  const content = allowed ? run(step.tool, step.input) : `PreToolUse:${step.tool} hook error: ${reason}`
  appendFileSync(join(dir, 'results.jsonl'), `${JSON.stringify({ tool: step.tool, allowed, content })}\n`)
  emit({ type: 'user', ...from, message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(allowed ? {} : { is_error: true }) }] } })
}
emit({ type: 'result', subtype: 'success', is_error: false, num_turns: n + 1, result: last })
