import { describe, expect, it } from 'vitest'
import { PROJECT_COLOURS, projectColour, tabProjectId } from '../../src/renderer/src/state/projectColour'

describe('projectColour', () => {
  it('gives a project the same colour every time, from the palette', () => {
    const colour = projectColour('project-a')
    expect(projectColour('project-a')).toBe(colour)
    expect(PROJECT_COLOURS).toContain(colour)
  })

  it('spreads projects across the palette', () => {
    const ids = Array.from({ length: 40 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    expect(new Set(ids.map(projectColour)).size).toBeGreaterThanOrEqual(PROJECT_COLOURS.length - 2)
  })
})

describe('tabProjectId', () => {
  const jobs = { j1: { projectId: 'p1' } }

  it("finds the project of a job's tab, and of files opened from that job", () => {
    expect(tabProjectId({ kind: 'job', jobId: 'j1' }, jobs)).toBe('p1')
    expect(tabProjectId({ kind: 'file', scope: { kind: 'job', id: 'j1' }, path: 'a.ts', preview: false }, jobs)).toBe('p1')
  })

  it('uses the project itself for chats and project files', () => {
    expect(tabProjectId({ kind: 'chat', projectId: 'p2' }, jobs)).toBe('p2')
    expect(
      tabProjectId({ kind: 'diff', scope: { kind: 'project', id: 'p3' }, path: 'a.ts', oldPath: null, preview: true }, jobs),
    ).toBe('p3')
  })

  it('has none for tabs without a project or an unknown job', () => {
    expect(tabProjectId({ kind: 'new-job' }, jobs)).toBeNull()
    expect(tabProjectId({ kind: 'location-picker', mode: 'project' }, jobs)).toBeNull()
    expect(tabProjectId({ kind: 'job', jobId: 'gone' }, jobs)).toBeNull()
  })
})
