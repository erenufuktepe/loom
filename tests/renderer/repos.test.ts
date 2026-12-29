import { describe, expect, it } from 'vitest'
import type { Host, HostState, Job, KerberosStatus, KubeFolder, Project, ProjectRoot } from '@shared/models'
import { jobCounts, kerberosTool, kubeTool, machineSections, machineState, readable, repoGroups, sidebarRepos } from '../../src/renderer/src/state/repos'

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

it('groups repos by linked folder, an empty one included, then the ones added one by one', () => {
  const inRoot = (id: string, rootId: string | null) => ({ ...project(id, null), rootId })
  const roots = [root('r1', null), root('r2', null)]
  const groups = repoGroups({ hostId: null, name: 'x', roots, projects: [inRoot('a', 'r1'), inRoot('b', null), inRoot('c', 'gone')] })
  expect(groups.map((group) => [group.root?.id ?? null, group.projects.map((p) => p.id)])).toEqual([
    ['r1', ['a']],
    ['r2', []],
    [null, ['b', 'c']],
  ])
})

describe('sidebarRepos', () => {
  const inRoot = (id: string, hostId: string | null, rootId: string | null) => ({ ...project(id, hostId), rootId })
  const local = [inRoot('a', null, 'r1'), inRoot('b', null, null)]

  it('groups by workspace and leaves out empty ones, without naming the only machine', () => {
    expect(sidebarRepos(local, [root('r1', null), root('r2', null)], [host('h1', 'dev')])).toEqual([
      { key: 'r1', name: 'r1', machine: null, projects: [local[0]] },
      { key: 'alone:local', name: 'Other repos', machine: null, projects: [local[1]] },
    ])
  })

  it('names the machines once repos are on several', () => {
    const groups = sidebarRepos([...local, inRoot('c', 'h1', 'r3')], [root('r1', null), root('r3', 'h1')], [host('h1', 'dev')])
    expect(groups.map((group) => [group.name, group.machine])).toEqual([
      ['r1', 'This computer'],
      ['Other repos', 'This computer'],
      ['r3', 'dev'],
    ])
  })
})

describe('kerberosTool', () => {
  const now = 1_000_000_000
  const status = (principal: string | null, left: number | null): KerberosStatus => ({
    principal,
    hasPassword: principal !== null,
    renewedAt: null,
    ticket: left === null ? null : { state: 'valid', principal: 'me@X', expiresAt: now + left },
  })

  it('opens only for a ticket Loom can renew that is about to go', () => {
    expect(kerberosTool(status('me@X', 5 * 60_000), now)).toMatchObject({ tone: 'warn', attention: true })
    expect(kerberosTool(status('me@X', -1000), now)).toMatchObject({ tone: 'bad', attention: true })
    expect(kerberosTool(status('me@X', 5 * 3_600_000), now)).toMatchObject({ tone: 'ok', attention: false })
    expect(kerberosTool(status(null, 5 * 60_000), now)).toMatchObject({ tone: 'warn', attention: false })
  })

  it('says when it is not set up, or its machine not connected', () => {
    expect(kerberosTool(status(null, null), now).text).toBe('not set up')
    expect(kerberosTool(status('me@X', null), now).text).toBe('not connected')
  })
})

it('sums up kubeconfigs, or says what could not be read', () => {
  const file = (contexts: number, error: string | null = null) => ({ contexts: Array.from({ length: contexts }, () => ({})), error })
  const folder = (files: unknown[] | null, error: string | null = null) => ({ path: '/k', files, error }) as KubeFolder
  expect(kubeTool([]).text).toBe('not set up')
  expect(kubeTool([folder(null)]).text).toBe('not connected')
  expect(kubeTool([folder([file(1)])]).text).toBe('1 context')
  expect(kubeTool([folder([file(2), file(1)])]).text).toBe('3 contexts')
  expect(kubeTool([folder([file(2), file(0, 'bad YAML')])])).toMatchObject({ tone: 'warn', text: "can't read a file" })
  expect(kubeTool([folder([], 'gone')])).toMatchObject({ tone: 'warn', text: "can't read a folder" })
})
