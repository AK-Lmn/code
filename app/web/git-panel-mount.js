// Mounts the Git panel: fetches GET /api/git (app/server/routes-git.ts), turns the GitPanelData into the
// view model with buildGitPanelView, and hands that to renderGit. A failed request still renders, as an
// error view, so the panel never keeps stale data silently. The fetch and render functions are injected.
import { ApiError, call } from './api.js'
import { buildGitPanelView } from './git-panel-view.js'
import { renderGit } from './panels.js'
import { describeError } from './dom.js'

export const GIT_ROUTE = '/api/git'

// Returns the GitPanelData from the server. Throws ApiError on an HTTP failure.
export async function fetchGitPanel(fetchImpl) {
  const r = await call(fetchImpl, GIT_ROUTE)
  if (!r.ok) throw new ApiError(r.body?.error ?? `HTTP ${r.status}`, r.status)
  return r.body
}

// One refresh cycle. Returns the view model that was rendered.
export async function refreshGitPanel(fetchImpl, render = renderGit) {
  let view
  try {
    view = buildGitPanelView(await fetchGitPanel(fetchImpl))
  } catch (err) {
    view = buildGitPanelView({ ok: false, reason: describeError(err), sensitive: [] })
  }
  render(view)
  return view
}

// Mounts the panel for one page: returns a zero-argument refresh function that app.js calls on each cycle.
export function mountGitPanel(fetchImpl, render = renderGit) {
  return () => refreshGitPanel(fetchImpl, render)
}
