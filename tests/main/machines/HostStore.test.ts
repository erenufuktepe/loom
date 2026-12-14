import { describe, expect, it } from 'vitest'
import { HostStore } from '../../../src/main/machines/HostStore'
import { ProjectStore } from '../../../src/main/projects/ProjectStore'
import { memoryDatabase } from '../../fixtures'

describe('HostStore', () => {
  it('adds a workspace once and labels it after the workspace name', () => {
    const hosts = new HostStore(memoryDatabase())
    const host = hosts.add({ workspace: 'alice/dev', agent: null })
    expect(host).toMatchObject({ kind: 'coder', workspace: 'alice/dev', agent: null, label: 'dev' })
    expect(hosts.add({ workspace: 'alice/dev', agent: null }).id).toBe(host.id)
    expect(hosts.list()).toEqual([host])
    expect(hosts.get(host.id)).toEqual(host)
    expect(hosts.get('nope')).toBeNull()
  })

  it('adds the agent to the label and keeps agents of one workspace apart', () => {
    const hosts = new HostStore(memoryDatabase())
    const main = hosts.add({ workspace: 'alice/dev', agent: null })
    const gpu = hosts.add({ workspace: 'alice/dev', agent: 'gpu' })
    expect(gpu.label).toBe('dev.gpu')
    expect(gpu.id).not.toBe(main.id)
    expect(hosts.add({ workspace: 'alice/dev', agent: 'gpu' }).id).toBe(gpu.id)
  })

  it('removes a host without projects and refuses one that is in use', () => {
    const database = memoryDatabase()
    const hosts = new HostStore(database)
    const projects = new ProjectStore(database)
    const free = hosts.add({ workspace: 'alice/free', agent: null })
    hosts.remove(free.id)
    expect(hosts.get(free.id)).toBeNull()

    const used = hosts.add({ workspace: 'alice/used', agent: null })
    const project = projects.add('/home/coder/app', used.id)
    expect(() => hosts.remove(used.id)).toThrow('This workspace still has projects')
    projects.remove(project.id)
    projects.addRoot('/home/coder', used.id)
    expect(() => hosts.remove(used.id)).toThrow('This workspace still has projects')
  })
})
