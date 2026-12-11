import { describe, expect, it } from 'vitest'
import { toolSummary } from '../../src/shared/toolSummary'

describe('toolSummary', () => {
  it('uses the first line of the most telling field', () => {
    expect(toolSummary({ command: 'npm test\n--watch' })).toBe('npm test')
    expect(toolSummary({ file_path: 'src/a.ts', pattern: 'x' })).toBe('src/a.ts')
    expect(toolSummary({ skill: 'review' })).toBe('review')
  })

  it('gives an empty string for anything else', () => {
    expect(toolSummary(null)).toBe('')
    expect(toolSummary({ other: 1 })).toBe('')
    expect(toolSummary({ command: 42 })).toBe('')
  })
})
