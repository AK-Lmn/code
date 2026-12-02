// Mounts the backend badge (ADR-120) into the composer header, next to the model select. The view-model lives in
// backend-badge.js. This file only writes to the element, and it writes text with textContent and a class name,
// never by parsing markup. Until a backend header has been seen, the badge says the reply may fall back to third-party models.

import { backendBadge } from './backend-badge.js'

export const BADGE_ID = 'backend-badge'
export const PENDING_TEXT = 'may fall back to third-party models'
const BASE_CLASS = 'backend-badge'

// Shows the pre-header state. Called on load and whenever no header has been seen yet.
export function renderPendingBadge(el) {
  if (!el) return false
  el.textContent = PENDING_TEXT
  el.className = `${BASE_CLASS} warn`
  el.dataset.backend = 'pending'
  return true
}

// Renders the view-model for a backend header value. Absent or unknown headers render as not verified.
export function renderBackendBadge(el, header) {
  if (!el) return false
  const badge = backendBadge(header)
  el.textContent = badge.label
  el.className = `${BASE_CLASS} ${badge.tone}`
  el.dataset.backend = badge.backend
  return true
}

// Finds the badge element in a document-like root and renders it. Passing undefined means no header has been
// seen yet, so the pending text shows. Returns the element, or null when the page has no badge.
export function mountBackendBadge(root, header) {
  const el = root && typeof root.getElementById === 'function' ? root.getElementById(BADGE_ID) : null
  if (!el) return null
  if (header === undefined) renderPendingBadge(el)
  else renderBackendBadge(el, header)
  return el
}
