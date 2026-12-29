import { describe, expect, it } from 'vitest'
import { compareKey, isDirty, isUnchanged, shortRef, toCompareFile } from '../../src/renderer/src/state/compare'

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
    expect(file).toMatchObject({ status: 'ready', before: '', text: 'x', mtimeMs: 1, added: true })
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

describe('isUnchanged', () => {
  const file = (before: string, after: string) =>
    toCompareFile(change, { before: { kind: 'text', text: before }, after: { kind: 'text', text: after, mtimeMs: 1 } }, 0)

  it('looks at what is on disk, whatever the line endings', () => {
    expect(isUnchanged(file('a\nb\n', 'a\r\nb\r\n'))).toBe(true)
    expect(isUnchanged(file('a', 'b'))).toBe(false)
  })

  it('keeps the editor open for unsaved edits, and a new or deleted empty file is a change', () => {
    expect(isUnchanged({ ...file('a', 'a'), text: 'ab' } as ReturnType<typeof file>)).toBe(false)
    expect(isUnchanged(toCompareFile(change, { before: { kind: 'missing' }, after: { kind: 'text', text: '', mtimeMs: 1 } }, 0))).toBe(false)
    expect(isUnchanged(toCompareFile(change, { before: { kind: 'text', text: '' }, after: { kind: 'missing' } }, 0))).toBe(false)
  })
})

describe('shortRef', () => {
  it('shortens commit ids only', () => {
    expect(shortRef('a'.repeat(40))).toBe('aaaaaaa')
    expect(shortRef('main')).toBe('main')
  })
})
