import { describe, expect, it } from 'vitest'
import { fileTree, findFiles, foldersOf, treeRows } from '../../src/renderer/src/state/fileTree'

describe('fileTree', () => {
  const tree = fileTree(['z.md', 'src/main/java/A.java', 'src/main/java/B.java', 'lib/part-10.ts', 'lib/part-2.ts', 'a.md'])

  it('shows folders first, a chain of single folders as one row', () => {
    expect(treeRows(tree, new Set()).map((row) => (row.kind === 'folder' ? row.label : row.path))).toEqual([
      'lib',
      'src/main/java',
      'a.md',
      'z.md',
    ])
  })

  it('unfolds what is open, with numbers in order', () => {
    expect(treeRows(tree, new Set(foldersOf('lib/part-2.ts'))).slice(0, 3)).toEqual([
      { kind: 'folder', path: 'lib', label: 'lib', depth: 0, open: true },
      { kind: 'file', path: 'lib/part-2.ts', depth: 1 },
      { kind: 'file', path: 'lib/part-10.ts', depth: 1 },
    ])
  })

  it('cuts a huge folder and says how many are left', () => {
    const rows = treeRows(fileTree(Array.from({ length: 310 }, (_, i) => `f${i}`)), new Set())
    expect(rows).toHaveLength(301)
    expect(rows.at(-1)).toEqual({ kind: 'more', path: '', count: 10, depth: 0 })
  })

  it('names every folder on the way to a file', () => {
    expect(foldersOf('a/b/c.ts')).toEqual(['a', 'a/b'])
    expect(foldersOf('c.ts')).toEqual([])
  })
})

describe('findFiles', () => {
  const files = ['src/state/store.ts', 'src/restore/index.ts', 'src/components/JobWorkspace.tsx', 'tests/state/restore.ts', 'docs/store-notes.md']
  const found = (query: string) => findFiles(files, query).shown

  it('puts names that start with it first, then words in names, then folders', () => {
    expect(found('STORE')).toEqual(['src/state/store.ts', 'docs/store-notes.md', 'tests/state/restore.ts', 'src/restore/index.ts'])
    expect(found('notes')).toEqual(['docs/store-notes.md'])
  })

  it('takes several words in any order, parts of a path, and initials', () => {
    expect(found('store src')).toEqual(['src/state/store.ts', 'src/restore/index.ts'])
    expect(found('sta/sto')).toEqual(['src/state/store.ts', 'tests/state/restore.ts'])
    expect(found('jw')).toEqual(['src/components/JobWorkspace.tsx'])
    expect(found('nothing')).toEqual([])
  })

  it('counts what it cuts, and stays quick over many files', () => {
    expect(findFiles(files, 'st', 2).more).toBe(2)
    const many = Array.from({ length: 20_000 }, (_, i) => `packages/p${i % 50}/src/module-${i % 300}/Component${i}.tsx`)
    const start = performance.now()
    expect(findFiles(many, 'comp 19').shown.length).toBe(200)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})
