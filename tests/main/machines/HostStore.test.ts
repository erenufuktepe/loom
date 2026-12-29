import { describe, expect, it } from 'vitest'
import { HostStore } from '../../../src/main/machines/HostStore'
import { ProjectStore } from '../../../src/main/projects/ProjectStore'
import { memoryDatabase } from '../../fixtures'

describe('HostStore', () => {
  it('adds a workspace once and labels it after the workspace name', () => {
    const hosts = new HostStore(memoryDatabase())
    const host = hosts.add({ address: 'alice/dev', agent: null })
    expect(host).toMatchObject({ kind: 'coder', address: 'alice/dev', agent: null, label: 'dev' })
    expect(hosts.add({ address: 'alice/dev', agent: null }).id).toBe(host.id)
    expect(hosts.list()).toEqual([host])
    expect(hosts.get(host.id)).toEqual(host)
    expect(hosts.get('nope')).toBeNull()
  })

  it('adds the agent to the label and keeps agents of one workspace apart', () => {
    const hosts = new HostStore(memoryDatabase())
    const main = hosts.add({ address: 'alice/dev', agent: null })
    const gpu = hosts.add({ address: 'alice/dev', agent: 'gpu' })
    expect(gpu.label).toBe('dev.gpu')
    expect(gpu.id).not.toBe(main.id)
    expect(hosts.add({ address: 'alice/dev', agent: 'gpu' }).id).toBe(gpu.id)
  })

  it('adds and changes a server, and finds it by its address', () => {
    const hosts = new HostStore(memoryDatabase())
    const details = { address: 'ada@box', label: 'box', identityFile: null, hostKey: 'ssh-ed25519 SHA256:x' }
    const server = hosts.saveServer(details)
    expect(server).toEqual({ id: server.id, kind: 'ssh', agent: null, ...details })
    expect(hosts.server('ada@box')).toEqual(server)
    const changed = hosts.saveServer({ ...details, label: 'lab', identityFile: '/keys/box' }, server.id)
    expect(changed).toEqual({ ...server, label: 'lab', identityFile: '/keys/box' })
    expect(hosts.list()).toEqual([changed])
    expect(() => hosts.saveServer(details, 'gone')).toThrow('no longer in Loom')
  })

  it('removes a host without projects and refuses one that is in use', () => {
    const database = memoryDatabase()
    const hosts = new HostStore(database)
    const projects = new ProjectStore(database)
    const free = hosts.add({ address: 'alice/free', agent: null })
    hosts.remove(free.id)
    expect(hosts.get(free.id)).toBeNull()

    const used = hosts.add({ address: 'alice/used', agent: null })
    const project = projects.add('/home/coder/app', used.id)
    expect(() => hosts.remove(used.id)).toThrow('This machine still has repos or workspaces')
    projects.remove(project.id)
    projects.addRoot('/home/coder', used.id)
    expect(() => hosts.remove(used.id)).toThrow('This machine still has repos or workspaces')
  })
})
