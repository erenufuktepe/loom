import { describe, expect, it } from 'vitest'
import { buildTree, languageFor } from '../../src/renderer/src/state/fileTree'

describe('buildTree', () => {
  it('nests paths into folders, folders first, each level sorted', () => {
    expect(buildTree(['src/b.ts', 'README.md', 'src/a/x.ts', 'a.txt'])).toEqual([
      {
        name: 'src',
        path: 'src',
        children: [
          { name: 'a', path: 'src/a', children: [{ name: 'x.ts', path: 'src/a/x.ts' }] },
          { name: 'b.ts', path: 'src/b.ts' },
        ],
      },
      { name: 'a.txt', path: 'a.txt' },
      { name: 'README.md', path: 'README.md' },
    ])
  })

  it('is empty for no files', () => {
    expect(buildTree([])).toEqual([])
  })
})

describe('languageFor', () => {
  it('picks a language from the extension, case-insensitively', () => {
    expect(languageFor('src/App.tsx')).toBe('tsx')
    expect(languageFor('a.ts')).toBe('typescript')
    expect(languageFor('a.mjs')).toBe('javascript')
    expect(languageFor('A.JSON')).toBe('json')
    expect(languageFor('notes.md')).toBe('markdown')
    expect(languageFor('x.py')).toBe('python')
    expect(languageFor('s.css')).toBe('css')
    expect(languageFor('i.html')).toBe('html')
  })

  it('gives null for anything else', () => {
    expect(languageFor('Makefile')).toBeNull()
    expect(languageFor('a.rs')).toBeNull()
  })
})
