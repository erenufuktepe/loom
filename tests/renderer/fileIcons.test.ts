import { describe, expect, it } from 'vitest'
import { fileIcon, fileIconId, languageIdOf } from '../../src/renderer/src/state/fileIcons'

describe('fileIconId', () => {
  it("gives each language VS Code's Seti icon", () => {
    expect(fileIconId('src/Main.java')).toBe('_java')
    expect(fileIconId('app.py')).toBe('_python')
    expect(fileIconId('a.ts')).toBe('_typescript')
    expect(fileIconId('App.tsx')).toBe('_react')
    expect(fileIconId('lib.rs')).toBe('_rust')
    expect(fileIconId('Service.cs')).toBe('_c-sharp')
    expect(fileIconId('main.go')).toBe('_go2')
  })

  it('prefers the whole name, then the longest extension, then the language', () => {
    expect(fileIconId('LICENSE')).toBe('_license')
    expect(fileIconId('store.test.ts')).toBe(fileIconId('x.test.ts'))
    expect(fileIconId('store.test.ts')).not.toBe(fileIconId('store.ts'))
    expect(fileIconId('Dockerfile')).toBe('_docker')
    expect(fileIconId('docker/Dockerfile.dev')).toBe('_docker')
    expect(fileIconId('.gitignore')).toBe('_git')
  })

  it('falls back to the plain file icon', () => {
    expect(fileIconId('notes.unknownext')).toBe('_default')
    // Object.prototype names are not icons.
    expect(fileIconId('x.constructor')).toBe('_default')
  })
})

describe('languageIdOf', () => {
  it('finds languages by name, pattern and extension', () => {
    expect(languageIdOf('Makefile')).toBe('makefile')
    expect(languageIdOf('.env.local')).toBe('dotenv')
    expect(languageIdOf('docker-compose.prod.yml')).toBe('dockercompose')
    expect(languageIdOf('run.SH')).toBe('shellscript')
  })
})

describe('fileIcon', () => {
  it("turns the theme's CSS escape into the font character, with its colour", () => {
    const icon = fileIcon('a.py')
    expect(icon.character).toHaveLength(1)
    expect(icon.character.codePointAt(0)).toBeGreaterThan(0xe000)
    expect(icon.color).toMatch(/^#[0-9a-f]{6}$/i)
  })
})
