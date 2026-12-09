import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { checkInit, claudeArgs, claudeEnv, decide, DENY_RULES, hookSettings, readDefinition, toolLine, versionAtLeast, type Where, mcpEntry } from './claude-code'
import { NO_PROMPT } from './command'
import { beginWrite, heldWrites, recover, settleWrite } from './journal'
import { isSecretPath } from './paths'

const COPY = resolve(import.meta.dir, '../../../app/connectors/claude-local.json')
const connector = () => JSON.parse(readFileSync(COPY, 'utf8'))

describe('the connector file', () => {
  // A copy of flisk-sh/connectors connectors/claude-local.json at commit a287ef7. Change it there, then recopy and
  // update both values here; this test fails on a hand edit.
  test('is the unedited copy', () => {
    expect(createHash('sha256').update(readFileSync(COPY)).digest('hex')).toBe('3e3c6c74b3ea9f3d6ef4985d4066442816bb500cfff105ab632892b7db5ff689')
  })
  test('defines the login; a copy this adapter does not understand is refused', () => {
    expect(readDefinition(connector())).toEqual({ models: ['sonnet', 'opus', 'haiku'], minVersion: '2.1.295', signIn: 'claude auth login' })
    const broken = (change: (c: any) => void) => {
      const c = connector()
      change(c)
      return () => readDefinition(c)
    }
    expect(broken((c) => (c.login.models[0].id = '--dangerously-skip-permissions'))).toThrow('model')
    expect(broken((c) => (c.agent.protocol = 'acp'))).toThrow('protocol')
    expect(broken((c) => (c.agent.minVersion = 'latest'))).toThrow('version')
    expect(broken((c) => (c.capabilities = c.capabilities.filter((x: any) => x.id !== 'code')))).toThrow('code capability')
  })
})

describe('what runs', () => {
  test('versions compare by number', () => {
    expect(versionAtLeast('2.1.295', '2.1.295')).toBe(true)
    expect(versionAtLeast('2.10.0', '2.9.999')).toBe(true)
    expect(versionAtLeast('2.1.99', '2.1.295')).toBe(false)
    expect(versionAtLeast('', '2.1.295')).toBe(false)
  })
  test('only allow-listed environment names reach claude', () => {
    const env = claudeEnv({ HOME: '/h', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', CLAUDE_CODE_SIMPLE: '1', GH_TOKEN: 't' }, '/usr/bin', 'tok')
    expect(Object.keys(env).sort()).toEqual([...['CLAUDE_CODE_DISABLE_ATTACHMENTS', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_BACKGROUND_TASKS', 'CLAUDE_CODE_ENABLE_TASKS', 'CLAUDE_CODE_ENABLE_TODO_TOOLS', 'DISABLE_AUTOUPDATER', 'FLISK_HOOK_TOKEN', 'HOME', 'PATH', ...Object.keys(NO_PROMPT)].sort()])
    expect(env.GIT_TERMINAL_PROMPT).toBe('0')
  })
  test('the command line never skips permissions, and every hook that can block does', () => {
    const args = claudeArgs({ model: 'haiku', settingsPath: '/s.json', sessionId: 'id', resume: false })
    expect(args.join(' ')).not.toMatch(/dangerously|bypass|acceptEdits|dontAsk| auto |--allowed|--bare|--add-dir|--mcp-config|--plugin/)
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('')
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('manual')
    const { hooks } = hookSettings(1234)
    for (const h of [hooks.PreToolUse[0].hooks[0], hooks.UserPromptSubmit[0].hooks[0]]) {
      expect(h.onFailure).toBe('block')
      expect(h.url).toStartWith('http://127.0.0.1:1234/')
    }
    expect(JSON.stringify(hooks)).not.toMatch(/Bearer (?!\$FLISK_HOOK_TOKEN)/)
  })
  test('commits and pull requests are labelled Flisk Code', () => {
    expect(hookSettings(1).attribution).toEqual({ commit: 'Co-Authored-By: Flisk Code <noreply@flisk.si>', pr: 'Generated with Flisk Code' })
  })
  test('init may list EndConversation and nothing else extra', () => {
    const init = { tools: ['Read', 'Glob', 'Grep', 'EndConversation'], mcp_servers: [], permissionMode: 'default', plugins: [] }
    expect(checkInit(init)).toBeNull()
    expect(checkInit({ ...init, tools: ['WebFetch'] })).toContain('WebFetch')
    expect(checkInit({})).not.toBeNull()
  })
  test('every deny rule names a path the file tools treat as secret (or git metadata)', () => {
    for (const rule of DENY_RULES) {
      const sample = `/p/${rule.slice('Read(**/'.length, -1).replace('/**', '/f').replaceAll('*', 'x')}`
      if (!sample.includes('/.git/')) expect([rule, isSecretPath(sample)]).toEqual([rule, true])
    }
    for (const p of ['/h/.flisk-ai-bridge/token', '/h/.claude/.credentials.json', '/h/.claude.json']) expect(isSecretPath(p)).toBe(true)
  })
})

describe('the verdict on a call', () => {
  const root = mkdtempSync(join(tmpdir(), 'cc-root-'))
  writeFileSync(join(root, 'a.txt'), 'one two one')
  const w: Where = { root, dataDir: join(root, 'no-such-data'), maxChars: 100 }
  const kind = (tool: string, input: unknown, where = w) => decide(tool, input, where).kind

  test('reads inside the project need no card; searches cannot leave it or aim at secrets', () => {
    expect(kind('Read', { file_path: join(root, 'a.txt'), limit: 5 })).toBe('allow')
    expect(kind('Glob', { pattern: '**/*.{ts,js}' })).toBe('allow')
    expect(kind('Grep', { pattern: '\\bone\\b', glob: '*.txt', output_mode: 'content', '-n': true })).toBe('allow')
    for (const pattern of ['/etc/*', '~/x', '../*', 'a/../../b', '{..,a}/*', '{a,/etc}/*', '\\.\\./x']) expect([pattern, kind('Glob', { pattern })]).toEqual([pattern, 'deny'])
    for (const glob of ['../*', '**/.env', '*.pem']) expect([glob, kind('Grep', { pattern: 'x', glob })]).toEqual([glob, 'deny'])
    // Outside is never read without the person allowing that folder (ADR-135).
    expect(kind('Grep', { pattern: 'x', path: '/etc' })).toBe('folder')
    expect(kind('Read', { file_path: join(root, '.git/config') })).toBe('deny')
    expect(kind('Read', {})).toBe('deny')
    expect(kind('Read', null)).toBe('deny')
    expect(kind('constructor', {})).toBe('deny')
  })
  test('a path Claude Code would read differently ("~", surrounding space) is refused', () => {
    for (const path of ['~', '~/outside', ' ~/outside', ' /etc', '\t/etc', 'a.txt ']) {
      expect([path, kind('Grep', { pattern: 'x', path }), kind('Glob', { pattern: '*', path }), kind('Read', { file_path: path })]).toEqual([path, 'deny', 'deny', 'deny'])
      expect([path, kind('Write', { file_path: path, content: '' })]).toEqual([path, 'deny'])
    }
  })
  test('writes and commands card, and nothing may be too long to show', () => {
    expect(kind('Bash', { command: 'ls' })).toBe('card')
    expect(kind('Bash', { command: 'ls', run_in_background: false })).toBe('deny')
    expect(kind('Bash', { command: 'x'.repeat(101) })).toBe('deny')
    expect(kind('Write', { file_path: join(root, 'b'), content: 'x'.repeat(101) })).toBe('deny')
    for (const p of ['.github/workflows/ci.yml', '.Claude/x', '.mcp.json', '.env', '../out']) expect([p, kind('Write', { file_path: join(root, p), content: '' })]).toEqual([p, 'deny'])
  })
  test('an Edit carries the content it will leave, when that can be known', () => {
    const edit = (old_string: string, replace_all: boolean) => decide('Edit', { file_path: join(root, 'a.txt'), old_string, new_string: '$&', replace_all }, w) as any
    expect(edit('two', false).write.after).toBe('one $& one')
    expect(edit('one', true).write.after).toBe('$& two $&')
    expect(edit('one', false).write.after).toBeUndefined()
  })
  test('transcript lines use the words the UI groups by', () => {
    expect(toolLine('Edit', { file_path: join(root, 'src/a.ts') }, root)).toBe('Updated src/a.ts')
    expect(toolLine('Bash', { command: 'a\nb' }, root)).toBe('Ran a b')
    // A call that never ran must not borrow the words of one that did.
    expect(toolLine('Write', { file_path: join(root, 'n.md') }, root, 'not approved')).toBe('Not done: Write n.md (not approved)')
  })
})

describe('another folder (ADR-135)', () => {
  const root = mkdtempSync(join(tmpdir(), 'cc-root-'))
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'cc-other-')))
  for (const d of ['.git', '.github', 'src']) mkdirSync(join(other, d))
  writeFileSync(join(other, 'src/a.ts'), 'a')
  const w: Where = { root, dataDir: join(root, 'data'), maxChars: 100 }
  const allowed: Where = { ...w, folders: [other] }
  const read = (file_path: string, where = w) => decide('Read', { file_path }, where)

  test('the repository that holds the path is offered, and nothing runs until the run was started with it', () => {
    expect(read(join(other, 'src/a.ts'))).toEqual({ kind: 'folder', dir: other, target: join(other, 'src/a.ts') })
    expect(decide('Write', { file_path: join(other, 'new/deep.ts'), content: '' }, w)).toMatchObject({ kind: 'folder', dir: other })
    expect(read(join(other, 'src/a.ts'), allowed)).toEqual({ kind: 'allow', target: join(other, 'src/a.ts') })
    expect(decide('Grep', { pattern: 'a', path: other }, allowed).kind).toBe('allow')
    const write = decide('Write', { file_path: join(other, 'src/b.ts'), content: 'b' }, allowed)
    expect(write).toMatchObject({ kind: 'card', target: join(other, 'src/b.ts'), args: { path: join(other, 'src/b.ts') } })
  })
  test('secrets, git metadata and protected files stay refused, allowed or not', () => {
    symlinkSync('/etc/hosts', join(other, 'out'))
    for (const where of [w, allowed]) {
      for (const p of ['.env', 'src/k.pem', '.git/config', '.ssh/id_rsa']) expect([p, read(join(other, p), where).kind]).toEqual([p, 'deny'])
    }
    expect(decide('Write', { file_path: join(other, '.github/ci.yml'), content: '' }, allowed).kind).toBe('deny')
    // A link out of an allowed folder is outside again.
    expect(read(join(other, 'out'), allowed)).toMatchObject({ kind: 'folder' })
  })
  test.if(process.platform === 'darwin')('a folder that holds the second mount of the home folder is never offered', () => {
    for (const p of ['/System', '/System/Volumes', '/System/Volumes/Data']) expect([p, decide('Grep', { pattern: 'x', path: p }, w).kind]).toEqual([p, 'deny'])
  })
  test('the home folder, app settings, our data and a missing folder are never offered', () => {
    for (const p of [homedir(), join(homedir(), 'x.txt'), '/', join(homedir(), '.claude/projects/x'), join(homedir(), 'Library/x'), '/no-such-top/x/y']) {
      expect([p, read(p).kind]).toEqual([p, 'deny'])
    }
    const data = mkdtempSync(join(tmpdir(), 'cc-data-'))
    expect(read(join(data, 'threads/x.json'), { ...w, dataDir: data }).kind).toBe('deny')
  })
  test('allowed folders go on the command line, before the list of deny rules; claude is told how to ask', () => {
    const args = claudeArgs({ model: 'sonnet', settingsPath: 's', sessionId: 'id', resume: true, version: '2.1.332', addDirs: [other, root] })
    expect(args.slice(args.indexOf('--add-dir'), args.indexOf('--add-dir') + 4)).toEqual(['--add-dir', other, root, '--disallowedTools'])
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain('Do not tell the person to run claude')
    // So a session begun before this gets the line too.
    expect(args[args.indexOf('--system-prompt-snapshot') + 1]).toBe('off')
  })
})

describe('journal around an outside write', () => {
  test('recover leaves a held write alone; settling keeps a real change and drops none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cc-j-'))
    const file = join(dir, 'f')
    writeFileSync(file, 'before')
    beginWrite(dir, 't:1', file)
    heldWrites.add('t:1')
    expect(recover(dir)).toEqual([]) // not yet written: it must not be dropped
    writeFileSync(file, 'something else')
    expect(recover(dir)).toEqual([]) // written, not reported: it must not be marked a conflict
    settleWrite(dir, 't:1')
    beginWrite(dir, 't:2', file)
    settleWrite(dir, 't:2')
    expect(recover(dir)).toEqual([])
    expect(existsSync(join(dir, 'journal'))).toBe(true)
    expect(() => settleWrite(dir, 't:2')).toThrow('no journal entry')
  })
})

describe('one MCP server from the person (ADR-128)', () => {
  const w = { root: process.cwd(), dataDir: '/tmp/none', maxChars: 200, mcp: 'linear-server' }
  const init = (tools: string[], name: string) => ({ tools, mcp_servers: [{ name }], permissionMode: 'default', plugins: [] })

  test('every call to that server is carded; another server is refused', () => {
    expect(decide('mcp__linear-server__list_issues', { q: 'a' }, w)).toEqual({ kind: 'card', target: 'linear-server__list_issues', args: { arguments: '{"q":"a"}' } })
    expect(decide('mcp__other__list', {}, w).kind).toBe('deny')
    expect(decide('mcp__linear-server__list_issues', {}, { ...w, mcp: undefined }).kind).toBe('deny')
  })

  test('only that server may load', () => {
    expect(checkInit(init(['mcp__linear-server__x'], 'linear-server'), 'linear-server')).toBeNull()
    expect(checkInit(init([], 'other'), 'linear-server')).toBe('Claude Code loaded an MCP server')
    expect(checkInit(init([], 'linear-server'))).toBe('Claude Code loaded an MCP server')
  })

  test('a command server or one with stored headers is refused', () => {
    const cfg = { projects: { '/p': { mcpServers: { a: { type: 'http', url: 'https://x/mcp' }, b: { type: 'stdio', command: 'sh' }, c: { type: 'http', url: 'https://x', headers: { Authorization: 'k' } } } } } }
    expect(mcpEntry(cfg, '/p', 'a')).toEqual({ type: 'http', url: 'https://x/mcp' })
    for (const name of ['b', 'c', 'missing']) expect(() => mcpEntry(cfg, '/p', name)).toThrow()
  })
})

test('claude is told to sign the commits it makes', () => {
  const args = claudeArgs({ model: 'sonnet', settingsPath: 's.json', sessionId: 'id', resume: false })
  const said = args[args.indexOf('--append-system-prompt') + 1]!
  expect(said).toContain('Co-Authored-By: Claude Sonnet <noreply@anthropic.com>')
  expect(said).toContain('Co-Authored-By: Flisk Code <noreply@flisk.si>')
})
