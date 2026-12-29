import { describe, expect, it } from 'vitest'
import type { Host, HostState, Job, Project, ProjectRoot } from '@shared/models'
import { jobCounts, machineSections, machineState, readable } from '../../src/renderer/src/state/repos'

const project = (id: string, hostId: string | null) => ({ id, name: id, hostId }) as Project
const root = (id: string, hostId: string | null) => ({ id, name: id, path: `/${id}`, hiddenCount: 0, hostId }) as ProjectRoot
const host = (id: string, label: string) => ({ id, label }) as Host
const states = (connection: HostState['connection']): Record<string, HostState> => ({ h1: { hostId: 'h1', connection, message: null } })

describe('machineSections', () => {
  it('puts this computer first, then each workspace, with its folders and repos, even an empty one', () => {
    const sections = machineSections(
      [project('a', null), project('b', 'h1')],
      [root('r1', null), root('r2', 'h1')],
      [host('h1', 'dev'), host('h2', 'gpu')],
    )
    expect(sections.map((s) => [s.name, s.projects.map((p) => p.id), s.roots.map((r) => r.id)])).toEqual([
      ['This computer', ['a'], ['r1']],
      ['dev', ['b'], ['r2']],
      ['gpu', [], []],
    ])
  })
})

describe('readable', () => {
  it('reads this computer, and a workspace only once connected', () => {
    expect(readable(null, {})).toBe(true)
    expect(readable('h1', states('connected'))).toBe(true)
    expect(readable('h1', states('idle'))).toBe(false)
    expect(readable('h1', {})).toBe(false)
  })
})

describe('machineState', () => {
  const section = (hostId: string | null, count: number) => ({
    hostId,
    name: 'x',
    roots: [],
    projects: Array.from({ length: count }, (_, i) => project(`p${i}`, hostId)),
  })

  it('counts repos and says how a workspace stands', () => {
    expect(machineState(section(null, 1), {})).toBe('1 repo')
    expect(machineState(section('h1', 2), states('connected'))).toBe('connected · 2 repos')
    expect(machineState(section('h1', 2), states('stopped'))).toBe('Stopped')
    expect(machineState(section('h1', 2), {})).toBe('not connected · 2 repos')
  })
})

it("counts each repo's jobs and the ones still working", () => {
  const job = (projectId: string, status: Job['status']) => ({ projectId, status }) as Job
  const counts = jobCounts([job('a', 'idle'), job('a', 'queued'), job('a', 'needs-approval'), job('b', 'failed')])
  expect(Object.fromEntries(counts)).toEqual({ a: { jobs: 3, working: 2 }, b: { jobs: 1, working: 0 } })
})
