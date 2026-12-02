import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PathError, isSecretPath, redact, resolveInProject } from './paths'
import { redact as unifiedRedact } from './redact'

let base: string
let root: string
let outside: string
let appData: string

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'paths-test-')))
  root = join(base, 'project')
  outside = join(base, 'elsewhere')
  appData = join(root, '.flisk-data')
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(outside, { recursive: true })
  mkdirSync(appData, { recursive: true })
  writeFileSync(join(root, 'src', 'a.ts'), 'x')
  writeFileSync(join(outside, 'secret.txt'), 'x')
  symlinkSync(outside, join(root, 'link-out'))
  symlinkSync(join(root, 'src', 'a.ts'), join(root, 'link-in'))
  symlinkSync(join(base, 'nowhere'), join(root, 'dangling'))
})

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return e instanceof PathError ? e.code : 'other'
  }
  return undefined
}

test('resolves a normal relative path inside the root', () => {
  expect(resolveInProject(root, 'src/a.ts')).toBe(join(realpathSync(root), 'src', 'a.ts'))
})

test('resolves a path that does not exist yet, if its parent is inside', () => {
  expect(resolveInProject(root, 'src/new/file.ts')).toBe(join(realpathSync(root), 'src', 'new', 'file.ts'))
})

test('rejects .. escapes', () => {
  expect(codeOf(() => resolveInProject(root, '../elsewhere/secret.txt'))).toBe('escape')
  expect(codeOf(() => resolveInProject(root, 'src/../../elsewhere/x'))).toBe('escape')
})

test('rejects absolute paths outside the root', () => {
  expect(codeOf(() => resolveInProject(root, join(outside, 'secret.txt')))).toBe('escape')
})

test('rejects a symlink in the root that points outside', () => {
  expect(codeOf(() => resolveInProject(root, 'link-out/secret.txt'))).toBe('escape')
})

test('rejects a dangling symlink in the root', () => {
  expect(codeOf(() => resolveInProject(root, 'dangling'))).toBe('escape')
})

test('accepts a symlink inside the root that stays inside', () => {
  expect(resolveInProject(root, 'link-in')).toBe(join(realpathSync(root), 'src', 'a.ts'))
})

test('rejects paths into the app data dir', () => {
  expect(codeOf(() => resolveInProject(root, '.flisk-data/key.json', appData))).toBe('app-data')
  expect(codeOf(() => resolveInProject(root, '.flisk-data', appData))).toBe('app-data')
})

test('does not confuse a sibling prefix with containment', () => {
  const sibling = join(base, 'project-evil')
  mkdirSync(sibling)
  writeFileSync(join(sibling, 'x.txt'), 'x')
  expect(codeOf(() => resolveInProject(root, join(sibling, 'x.txt')))).toBe('escape')
  expect(codeOf(() => resolveInProject(root, '.flisk-data-old/x', appData))).toBeUndefined()
})

test('rejects secret paths inside the root', () => {
  writeFileSync(join(root, '.env'), 'x')
  writeFileSync(join(root, '.env.local'), 'x')
  expect(codeOf(() => resolveInProject(root, '.env'))).toBe('secret')
  expect(codeOf(() => resolveInProject(root, '.env.local'))).toBe('secret')
})

test('isSecretPath covers the deny list', () => {
  const home = '/Users/someone'
  for (const p of [
    `${home}/.ssh/id_ed25519`,
    `${home}/.aws/credentials`,
    `${home}/.config/gh/hosts.yml`,
    `${home}/.npmrc`,
    `${home}/.netrc`,
    `${home}/Library/Keychains/login.keychain-db`,
    `/repo/keys/server.pem`,
    `/repo/keys/id_rsa`,
    `/repo/keys/id_rsa.pub`,
    '/repo/.env',
    '/repo/.env.production',
  ]) {
    expect(isSecretPath(p)).toBe(true)
  }
})

test('isSecretPath is case-insensitive for the deny list (case-insensitive APFS)', () => {
  const home = '/Users/someone'
  for (const p of [
    '/repo/.ENV',
    '/repo/.Env.Local',
    '/repo/KEY.PEM',
    '/repo/ID_RSA',
    `${home}/.SSH/id_rsa`,
    `${home}/.AWS/credentials`,
    `${home}/.NETRC`,
    `${home}/.NpmRc`,
    `${home}/Library/keychains/login.keychain-db`,
    `${home}/.Config/GH/hosts.yml`,
  ]) {
    expect(isSecretPath(p)).toBe(true)
  }
})

test('isSecretPath allows ordinary files and near-miss names', () => {
  for (const p of [
    '/repo/src/index.ts',
    '/repo/config/gh-notes.md',
    '/repo/.config/other/x.json',
    '/repo/environment/readme.md',
    '/repo/docs/ssh-setup.md',
    '/repo/pem-notes.txt',
  ]) {
    expect(isSecretPath(p)).toBe(false)
  }
})

test('redact masks known key shapes', () => {
  const samples = [
    'ghp_' + 'a'.repeat(36),
    'github_pat_' + 'B'.repeat(40),
    'AKIA' + 'ABCDEFGHIJKLMNOP',
    'fi-' + 'x'.repeat(24),
  ]
  for (const s of samples) {
    const out = redact(`token=${s} end`)
    expect(out).not.toContain(s)
    expect(out).toBe('token=[redacted] end')
  }
})

test('redact masks PEM private key blocks', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----'
  expect(redact(`before\n${pem}\nafter`)).toBe('before\n[redacted]\nafter')
})

test('redact masks the exact stored key and leaves other text alone', () => {
  expect(redact('key is sk-local-12345678 ok', 'sk-local-12345678')).toBe('key is [redacted] ok')
  expect(redact('nothing here', null)).toBe('nothing here')
  expect(redact('plain fi-short text')).toBe('plain fi-short text')
})

test('paths redact is the unified redact: masks truncated PEM and Bearer tokens', () => {
  expect(redact('head\n-----BEGIN OPENSSH PRIVATE KEY-----\nabc def')).toBe('head\n[redacted]')
  expect(redact('Authorization: Bearer abcdefgh12345678')).toBe('Authorization: Bearer [redacted]')
  const sample = 'a ghp_' + 'a'.repeat(36) + ' b -----BEGIN RSA PRIVATE KEY-----\nxx'
  expect(redact(sample)).toBe(unifiedRedact(sample))
})
