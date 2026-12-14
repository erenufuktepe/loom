import { describe, expect, it } from 'vitest'
import { buildTree } from '../../src/renderer/src/state/fileTree'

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
