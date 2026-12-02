// Static UI files from app/web. Served after publicGuard (exact Host and Origin, no token): the files hold no
// secrets, and a page load or <script> tag cannot send a bearer header. The API stays behind guard().
// Only the names in FILES are reachable; nothing is resolved from the request path.
import { publicGuard } from './guard'
import { WEB_FILES } from './web-files'

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
}

// URL path -> file under app/web. '/' is deliberately absent: it stays behind the bearer token (ADR-121, hostile test 5).
export const FILES: ReadonlyMap<string, string> = new Map([
  ['/index.html', 'index.html'],
  ['/app.js', 'app.js'],
  ['/api.js', 'api.js'],
  ['/dom.js', 'dom.js'],
  ['/model.js', 'model.js'],
  ['/panels.js', 'panels.js'],
  ['/approval-card-view.js', 'approval-card-view.js'],
  ['/backend-badge-mount.js', 'backend-badge-mount.js'],
  ['/backend-badge.js', 'backend-badge.js'],
  ['/demo.js', 'demo.js'],
  ['/effort.js', 'effort.js'],
  ['/git-panel-mount.js', 'git-panel-mount.js'],
  ['/git-panel-view.js', 'git-panel-view.js'],
  ['/key-screen.js', 'key-screen.js'],
  ['/keyboard-wire.js', 'keyboard-wire.js'],
  ['/mode-control.js', 'mode-control.js'],
  ['/mode-state.js', 'mode-state.js'],
  ['/shortcuts.js', 'shortcuts.js'],
  ['/step-groups.js', 'step-groups.js'],
  ['/tasks-list.js', 'tasks-list.js'],
  ['/lang-switch.js', 'lang-switch.js'],
  ['/styles.css', 'styles.css'],
  ['/components.css', 'components.css'],
])

// Files the approval origin serves (approval.ts). They hold no secret; the page reads it from the URL fragment.
export const APPROVAL_FILES: ReadonlyMap<string, string> = new Map([
  ['/', 'approvals.html'],
  ['/approvals.html', 'approvals.html'],
  ['/approvals.js', 'approvals.js'],
  ['/approvals.css', 'approvals.css'],
])

// Reads one whitelisted file. Returns 404 when the file is missing on disk.
export async function serveFile(name: string, headers: Record<string, string>): Promise<Response> {
  const path = WEB_FILES[name]
  const file = path === undefined ? null : Bun.file(path)
  if (file === null || !(await file.exists())) return new Response('not found', { status: 404, headers })
  const type = TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream'
  return new Response(file, { headers: { ...headers, 'content-type': type } })
}

// Returns null when the path is not a static file, so the caller falls through to the guarded routes.
export async function staticFor(req: Request, pathname: string, port: number, headers: Record<string, string>): Promise<Response | null> {
  const name = FILES.get(pathname)
  if (name === undefined || req.method !== 'GET') return null
  const denied = publicGuard(req, port)
  if (denied) return denied
  return serveFile(name, headers)
}
