import { describe, expect, it } from 'vitest'
import { languageOf } from '../../src/renderer/src/state/syntax'

describe('languageOf', () => {
  it('knows languages by extension, case-insensitively, inside folders', () => {
    const name = (path: string) => languageOf(path)?.name
    expect(name('src/App.tsx')).toBe('TSX')
    expect(name('a.ts')).toBe('TypeScript')
    expect(name('a.mjs')).toBe('JavaScript')
    expect(name('A.JSON')).toBe('JSON')
    expect(name('lib/main.rs')).toBe('Rust')
    expect(name('Service.cs')).toBe('C#')
    expect(name('config.yml')).toBe('YAML')
    expect(name('q.sql')).toBe('SQL')
    expect(name('run.sh')).toBe('Shell')
    expect(name('notes.md')).toBe('Markdown')
  })

  it('knows files by their whole name', () => {
    expect(languageOf('docker/Dockerfile')?.name).toBe('Dockerfile')
  })

  it('gives null for files it has no colours for', () => {
    expect(languageOf('LICENSE')).toBeNull()
    expect(languageOf('data.bin')).toBeNull()
  })
})
