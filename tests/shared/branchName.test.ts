import { describe, expect, it } from 'vitest'
import { branchName } from '../../src/shared/branchName'

describe('branchName', () => {
  it('starts with the card key, kebab-case, no slashes', () => {
    expect(branchName('APP-12 Fix login / signup bug')).toBe('app-12-fix-login-signup-bug')
  })

  it('drops accents and symbols', () => {
    expect(branchName('Çay & café: résumé')).toBe('cay-cafe-resume')
  })

  it('uses only the first line', () => {
    expect(branchName('Add retry\nmore details here')).toBe('add-retry')
  })

  it('cuts long titles at a word', () => {
    const name = branchName('APP-7 Make the scheduler retry failed jobs with exponential backoff and jitter')
    expect(name).toBe('app-7-make-the-scheduler-retry-failed-jobs-with')
    expect(name.length).toBeLessThanOrEqual(48)
  })

  it('has a fallback for titles with no letters', () => {
    expect(branchName('!!!')).toBe('loom-job')
  })
})
