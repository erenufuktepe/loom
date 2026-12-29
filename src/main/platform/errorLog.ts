import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

const MAX_BYTES = 1024 * 1024

/** Appends an error to a log file, since a packaged app has no console. At 1 MB the file moves to `<file>.old`. */
export function logError(file: string, context: string, error: unknown, now = new Date()): void {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error)
  console.error(`${context}:`, error)
  try {
    mkdirSync(dirname(file), { recursive: true })
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) renameSync(file, `${file}.old`)
    appendFileSync(file, `${now.toISOString()} ${context}: ${text}\n`)
  } catch {
    // A full or read-only disk mustn't turn one error into another.
  }
}
