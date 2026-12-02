// Launch-time session restore (backlog item 9). A thin wrapper over restoreSessions() from session-store.ts.
// It never throws: a failure to read the store is reported as `failed`, and corrupt files are quarantined by
// session-store. Callers log only the counts from bootSummary(); task goals and message content are never logged.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { restoreSessions, type RestoredSession } from './session-store'

export type BootRestore = {
  sessions: RestoredSession[]
  quarantinedCount: number
  failed: boolean
}

// The app data dir the server already uses for its key file (~/.flisk-code).
export const defaultAppDataDir = (): string => join(homedir(), '.flisk-code')

export function bootRestore(appDataDir: string): BootRestore {
  try {
    const { sessions, quarantined } = restoreSessions(appDataDir)
    return { sessions, quarantinedCount: quarantined.length, failed: false }
  } catch {
    return { sessions: [], quarantinedCount: 0, failed: true }
  }
}

// One line with counts only. Safe to print: it contains no goals, no messages and no file paths.
export function bootSummary(r: BootRestore): string {
  if (r.failed) return 'session restore skipped: the app data dir could not be read'
  return `restored ${r.sessions.length} session(s), quarantined ${r.quarantinedCount} corrupt file(s)`
}
