const ALLOW = ['PATH', 'LANG', 'TERM', 'TMPDIR']
export function childEnv(src: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of ALLOW) if (src[k] !== undefined) out[k] = src[k] as string
  return out
}
