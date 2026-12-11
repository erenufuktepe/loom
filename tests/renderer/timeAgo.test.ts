import { describe, expect, it } from 'vitest'
import { timeAgo } from '../../src/renderer/src/state/timeAgo'

const now = Date.parse('2026-06-01T12:00:00Z')
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString()

describe('timeAgo', () => {
  it('says now under a minute, and for times in the future', () => {
    expect(timeAgo(ago(30), now)).toBe('now')
    expect(timeAgo(ago(-60), now)).toBe('now')
  })

  it('uses the largest whole unit', () => {
    expect(timeAgo(ago(5 * 60), now)).toBe('5m')
    expect(timeAgo(ago(3 * 3600 + 59 * 60), now)).toBe('3h')
    expect(timeAgo(ago(2 * 86_400), now)).toBe('2d')
    expect(timeAgo(ago(65 * 86_400), now)).toBe('2mo')
    expect(timeAgo(ago(400 * 86_400), now)).toBe('1y')
  })
})
