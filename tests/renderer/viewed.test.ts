import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileChange } from '@shared/models'
import { isViewed, readFolders, useViewed, withMark } from '../../src/renderer/src/state/viewed'

const file = (path: string, patch: string): FileChange => ({
  path,
  oldPath: null,
  status: 'modified',
  additions: 1,
  deletions: 0,
  binary: false,
  patch,
  truncated: false,
})

describe('viewed marks', () => {
  const a = file('a', '+one')
  const b = file('b', '+two')

  it('count until the diff changes', () => {
    const marks = withMark({}, [a, b], a, true)
    expect(isViewed(marks, a)).toBe(true)
    expect(isViewed(marks, file('a', '+one'))).toBe(true)
    expect(isViewed(marks, file('a', '+uno'))).toBe(false)
    expect(isViewed(marks, b)).toBe(false)
  })

  it('go when cleared, and when their file left the list or changed', () => {
    const both = withMark(withMark({}, [a, b], a, true), [a, b], b, true)
    expect(Object.keys(withMark(both, [a, b], a, false))).toEqual(['b'])
    expect(Object.keys(withMark(both, [file('a', '+uno'), b], b, true))).toEqual(['b'])
  })
})

describe('useViewed', () => {
  const saved = new Map<string, string>()

  beforeEach(() => {
    saved.clear()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    })
    useViewed.setState({ folders: {} })
    return () => vi.unstubAllGlobals()
  })

  it('remembers the 50 folders used last, without empty ones', () => {
    const a = file('a', '+one')
    const { mark } = useViewed.getState()
    for (let i = 0; i < 52; i++) mark(`job:${i}`, [a], a, true)
    mark('job:2', [a], a, true)
    mark('job:3', [a], a, false)
    const keys = Object.keys(readFolders(saved.get('loom.viewed')!))
    expect(keys).toHaveLength(49)
    expect(keys.at(-1)).toBe('job:2')
    expect(keys).not.toContain('job:1')
  })

  it('starts empty from a damaged store', () => {
    expect(readFolders('nope')).toEqual({})
    expect(readFolders('[1]')).toEqual({})
    expect(readFolders(null)).toEqual({})
  })
})
