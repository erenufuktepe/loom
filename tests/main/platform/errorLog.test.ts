import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { logError } from '../../../src/main/platform/errorLog'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'loom-log-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

it('appends errors with their time, making the folder, and starts over once the file is big', () => {
  const file = join(dir, 'logs', 'main.log')
  logError(file, 'Startup', new Error('disk full'), new Date(0))
  logError(file, 'Page', 'crashed', new Date(0))
  const text = readFileSync(file, 'utf8')
  expect(text).toContain('1970-01-01T00:00:00.000Z Startup: Error: disk full')
  expect(text).toContain('Page: crashed')
  writeFileSync(file, 'x'.repeat(1024 * 1024 + 1))
  logError(file, 'Page', 'again')
  expect(readFileSync(file, 'utf8')).toMatch(/Page: again\n$/)
  expect(readFileSync(file, 'utf8').length).toBeLessThan(200)
  expect(existsSync(`${file}.old`)).toBe(true)
})

it('never throws when the log cannot be written', () => {
  writeFileSync(join(dir, 'file'), '')
  expect(() => logError(join(dir, 'file', 'main.log'), 'x', 'y')).not.toThrow()
})
