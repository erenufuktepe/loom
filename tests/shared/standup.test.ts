import { describe, expect, it } from 'vitest'
import { sinceLabel, standupSince } from '../../src/shared/standup'

describe('standupSince', () => {
  it('goes back to Friday on Monday, Saturday and Sunday', () => {
    for (const day of ['2026-12-14T09:00', '2026-12-12T09:00', '2026-12-13T09:00']) {
      expect(standupSince(new Date(day))).toEqual(new Date('2026-12-11T00:00'))
    }
  })

  it('goes back one day midweek', () => {
    expect(standupSince(new Date('2026-12-16T09:00'))).toEqual(new Date('2026-12-15T00:00'))
  })
})

describe('sinceLabel', () => {
  it('says yesterday for the day before, else the weekday', () => {
    expect(sinceLabel(new Date('2026-12-15T00:00'), new Date('2026-12-16T09:00'))).toBe('Since yesterday')
    expect(sinceLabel(new Date('2026-12-11T00:00'), new Date('2026-12-14T09:00'))).toBe('Since Fri')
  })
})
