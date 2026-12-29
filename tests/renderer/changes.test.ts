import { describe, expect, it } from 'vitest'
import type { FileChange } from '@shared/models'
import { changeTotals, countWidths, fileAt, folderLabels, movedFrom, nextToView } from '../../src/renderer/src/state/changes'

const file = (path: string, patch: Partial<FileChange> = {}): FileChange => ({
  path,
  oldPath: null,
  status: 'modified',
  additions: 0,
  deletions: 0,
  binary: false,
  patch: '',
  truncated: false,
  ...patch,
})

describe('change counts', () => {
  const files = [file('a', { additions: 120, deletions: 3 }), file('b', { additions: 5 })]

  it('add up, and tell how wide each column is with its sign', () => {
    expect(changeTotals(files)).toEqual({ additions: 125, deletions: 3 })
    expect(countWidths(files)).toEqual({ additions: 4, deletions: 2 })
    expect(countWidths([])).toEqual({ additions: 0, deletions: 0 })
  })
})

describe('folderLabels', () => {
  it('always shows the last folder, and enough to tell files of one name apart', () => {
    const labels = folderLabels(['README.md', 'src/lib/dates.ts', 'packages/api/src/index.ts', 'packages/web/src/index.ts'])
    expect(labels.get('README.md')).toEqual({ head: '', tail: '' })
    expect(labels.get('src/lib/dates.ts')).toEqual({ head: 'src', tail: '/lib' })
    expect(labels.get('packages/api/src/index.ts')).toEqual({ head: 'packages', tail: '/api/src' })
    expect(labels.get('packages/web/src/index.ts')).toEqual({ head: 'packages', tail: '/web/src' })
  })

  it('copes with one folder inside the other', () => {
    const labels = folderLabels(['src/index.ts', 'app/src/index.ts'])
    expect(labels.get('src/index.ts')).toEqual({ head: '', tail: 'src' })
    expect(labels.get('app/src/index.ts')).toEqual({ head: '', tail: 'app/src' })
  })
})

describe('movedFrom', () => {
  it('says the old name, with its folder only when that changed', () => {
    expect(movedFrom(file('src/new.ts', { oldPath: 'src/old.ts' }))).toBe('old.ts')
    expect(movedFrom(file('lib/a.ts', { oldPath: 'src/a.ts' }))).toBe('src/a.ts')
    expect(movedFrom(file('a.ts'))).toBeNull()
  })
})

describe('moving through the files', () => {
  const files = [file('a'), file('b'), file('c')]

  it('steps to a neighbour and stops at the ends', () => {
    expect(fileAt(files, 'a', 1)?.path).toBe('b')
    expect(fileAt(files, 'c', 1)).toBeNull()
    expect(fileAt(files, 'a', -1)).toBeNull()
    expect(fileAt(files, 'gone', 1)?.path).toBe('a')
    expect(fileAt(files, 'gone', -1)).toBeNull()
  })

  it('goes round to the files not viewed yet, until there are none', () => {
    expect(nextToView(files, 'b', (f) => f.path === 'c')?.path).toBe('a')
    expect(nextToView(files, 'b', (f) => f.path !== 'b')).toBeNull()
  })
})
