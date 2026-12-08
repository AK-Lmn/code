// The child env is an allowlist (ADR-114, ADR-139). It carries what a program needs to find the configuration and
// credentials the person already set up: the home folder for git, gh and ssh, the user for author lines, and the
// agent socket so a passphrase-protected key can sign. Secrets carried in variables (GH_TOKEN, provider keys) are
// still never passed.
const ALLOW = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'TERM', 'TMPDIR', 'SSH_AUTH_SOCK']
export function childEnv(src: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of ALLOW) if (src[k] !== undefined) out[k] = src[k] as string
  return out
}
