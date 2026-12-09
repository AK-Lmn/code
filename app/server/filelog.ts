import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

// The server's own log in the data folder: flisk-code.log, moved to flisk-code.log.1 at 1 MB (one old file kept).
// Secrets are cut out of every line before it is written; a log that cannot be written never stops the server.
export const LOG_LIMIT = 1_000_000

export function createFileLog(dataDir: string, redactAll: (line: string) => string, limit = LOG_LIMIT) {
  const path = join(dataDir, 'flisk-code.log')
  return {
    path,
    write(line: string) {
      try {
        mkdirSync(dataDir, { recursive: true, mode: 0o700 })
        try {
          if (statSync(path).size >= limit) renameSync(path, `${path}.1`)
        } catch {} // no file yet
        appendFileSync(path, `${new Date().toISOString()} ${redactAll(line)}\n`, { mode: 0o600 })
      } catch {}
    },
  }
}
