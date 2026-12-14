import { describe, expect, it } from 'vitest'
import { compareKey, isDirty, toCompareFile } from '../../src/renderer/src/state/compare'

const change = { path: 'src/a.ts', oldPath: null }

describe('compareKey', () => {
  it('keeps jobs and projects apart', () => {
    expect(compareKey({ kind: 'job', id: '1' })).toBe('job:1')
    expect(compareKey({ kind: 'project', id: '1' })).toBe('project:1')
  })
})

describe('toCompareFile', () => {
  it('makes a text file on disk editable, starting with no unsaved edits', () => {
    const file = toCompareFile(
      change,
      { before: { kind: 'text', text: 'old' }, after: { kind: 'text', text: 'new', mtimeMs: 5 } },
      2,
    )
    expect(file).toEqual({
      ...change,
      status: 'ready',
      before: 'old',
      text: 'new',
      saved: 'new',
      mtimeMs: 5,
      version: 2,
      conflict: false,
    })
    expect(isDirty(file)).toBe(false)
  })

  it('shows a new file against an empty before side', () => {
    const file = toCompareFile(change, { before: { kind: 'missing' }, after: { kind: 'text', text: 'x', mtimeMs: 1 } }, 0)
    expect(file).toMatchObject({ status: 'ready', before: '', text: 'x', mtimeMs: 1 })
  })

  it('shows a deleted file against an empty after side that cannot be saved', () => {
    const file = toCompareFile(change, { before: { kind: 'text', text: 'gone' }, after: { kind: 'missing' } }, 0)
    expect(file).toMatchObject({ status: 'ready', before: 'gone', text: '', mtimeMs: null })
  })

  it('says why when either side is binary or too large to show', () => {
    expect(toCompareFile(change, { before: { kind: 'binary' }, after: { kind: 'binary' } }, 0)).toEqual({
      ...change,
      status: 'unviewable',
      reason: 'binary',
    })
    expect(
      toCompareFile(change, { before: { kind: 'text', text: '' }, after: { kind: 'too-large', size: 9 } }, 0),
    ).toEqual({ ...change, status: 'unviewable', reason: 'too-large' })
  })
})

describe('isDirty', () => {
  it('is true once the after side differs from what is on disk', () => {
    const file = toCompareFile(change, { before: { kind: 'missing' }, after: { kind: 'text', text: 'a', mtimeMs: 1 } }, 0)
    expect(isDirty({ ...file, text: 'b' } as typeof file)).toBe(true)
    expect(isDirty({ ...change, status: 'loading' })).toBe(false)
  })
})
