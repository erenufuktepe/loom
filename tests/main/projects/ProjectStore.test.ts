import { describe, expect, it } from 'vitest'
import { HostStore } from '../../../src/main/machines/HostStore'
import { ProjectStore } from '../../../src/main/projects/ProjectStore'
import { memoryDatabase } from '../../fixtures'

describe('ProjectStore', () => {
  it('adds a folder named after its last path segment', () => {
    const store = new ProjectStore(memoryDatabase(), () => 42)
    const project = store.add('/work/api-service')
    expect(project).toMatchObject({ name: 'api-service', path: '/work/api-service', createdAt: 42, rootId: null })
    expect(store.get(project.id)).toEqual(project)
  })

  it('returns the existing project when the same folder is added twice', () => {
    const store = new ProjectStore(memoryDatabase())
    const first = store.add('/work/a')
    expect(store.add('/work/a').id).toBe(first.id)
    expect(store.list()).toHaveLength(1)
  })

  it('lists projects by name, ignoring case', () => {
    const store = new ProjectStore(memoryDatabase())
    store.add('/x/zeta')
    store.add('/x/Alpha')
    store.add('/x/beta')
    expect(store.list().map((p) => p.name)).toEqual(['Alpha', 'beta', 'zeta'])
  })

  it('makes one hidden general project per folder and machine, listed apart from the repos', () => {
    const database = memoryDatabase()
    const host = new HostStore(database).add({ workspace: 'alice/dev', agent: null })
    const store = new ProjectStore(database)
    const local = store.generalProject('/work', null)
    expect(local).toMatchObject({ name: 'General · work', path: '/work', hostId: null })
    expect(store.generalProject('/work', null).id).toBe(local.id)
    const remote = store.generalProject('/work', host.id)
    expect(remote.id).not.toBe(local.id)
    expect(store.list()).toEqual([])
    expect(store.generalProjects().map((project) => project.id).sort()).toEqual([local.id, remote.id].sort())
    expect(store.isGeneral(local.id)).toBe(true)
  })

  it('runs a general chat in a folder that is already a visible project without hiding it', () => {
    const store = new ProjectStore(memoryDatabase())
    const project = store.add('/work/app')
    expect(store.generalProject('/work/app', null)).toEqual(project)
    expect(store.list()).toEqual([project])
    expect(store.isGeneral(project.id)).toBe(false)
  })

  it('keeps one hidden project for a folder, out of the list', () => {
    const store = new ProjectStore(memoryDatabase())
    const first = store.hiddenProject('/data/standup')
    expect(store.hiddenProject('/data/standup').id).toBe(first.id)
    expect(store.get(first.id)).toMatchObject({ path: '/data/standup', hostId: null })
    expect(store.list()).toEqual([])
  })

  it('removes a project', () => {
    const store = new ProjectStore(memoryDatabase())
    const project = store.add('/x/a')
    store.remove(project.id)
    expect(store.get(project.id)).toBeNull()
  })

  describe('hosts', () => {
    it('keeps the same path on different hosts as separate projects', () => {
      const database = memoryDatabase()
      const host = new HostStore(database).add({ workspace: 'alice/dev', agent: null })
      const store = new ProjectStore(database)
      const local = store.add('/home/coder/app', null)
      const remote = store.add('/home/coder/app', host.id)
      expect(remote.id).not.toBe(local.id)
      expect(local.hostId).toBeNull()
      expect(remote.hostId).toBe(host.id)
      expect(store.add('/home/coder/app', host.id).id).toBe(remote.id)
      expect(store.add('/home/coder/app').id).toBe(local.id)
      expect(store.list()).toHaveLength(2)
    })

    it('keeps the same root path on different hosts as separate roots', () => {
      const database = memoryDatabase()
      const host = new HostStore(database).add({ workspace: 'alice/dev', agent: null })
      const store = new ProjectStore(database)
      const local = store.addRoot('/home/coder')
      const remote = store.addRoot('/home/coder', host.id)
      expect(remote.id).not.toBe(local.id)
      expect(remote.hostId).toBe(host.id)
      expect(store.addRoot('/home/coder', host.id).id).toBe(remote.id)
      expect(store.addRoot('/home/coder').id).toBe(local.id)
      expect(store.roots()).toHaveLength(2)
    })

    it('syncs a remote root without touching a local project at the same path', () => {
      const database = memoryDatabase()
      const host = new HostStore(database).add({ workspace: 'alice/dev', agent: null })
      const store = new ProjectStore(database)
      const local = store.add('/home/coder/app')
      const root = store.addRoot('/home/coder', host.id)
      store.sync(root.id, ['/home/coder/app'], () => false)
      expect(store.get(local.id)!.rootId).toBeNull()
      expect(store.list().filter((p) => p.hostId === host.id)).toHaveLength(1)
    })
  })

  describe('linked folders', () => {
    const none = () => false

    it('adds a root once per path', () => {
      const store = new ProjectStore(memoryDatabase())
      const root = store.addRoot('/r')
      expect(store.addRoot('/r').id).toBe(root.id)
      expect(store.roots()).toEqual([{ id: root.id, name: 'r', path: '/r', hiddenCount: 0, hostId: null }])
    })

    it('sync adds new repos under the root', () => {
      const store = new ProjectStore(memoryDatabase())
      const root = store.addRoot('/r')
      expect(store.sync(root.id, ['/r/a', '/r/b'], none)).toBe(true)
      expect(store.list().map((p) => [p.name, p.rootId])).toEqual([
        ['a', root.id],
        ['b', root.id],
      ])
      expect(store.sync(root.id, ['/r/a', '/r/b'], none)).toBe(false)
    })

    it('sync adopts a hand-added project with the same path', () => {
      const store = new ProjectStore(memoryDatabase())
      const added = store.add('/r/a')
      const root = store.addRoot('/r')
      store.sync(root.id, ['/r/a'], none)
      expect(store.list()).toEqual([{ ...added, rootId: root.id }])
    })

    it('a path already owned by another root moves to the root that syncs it', () => {
      const store = new ProjectStore(memoryDatabase())
      const first = store.addRoot('/r')
      const second = store.addRoot('/s')
      store.sync(first.id, ['/x/a'], none)
      store.sync(second.id, ['/x/a'], none)
      expect(store.list().map((p) => p.rootId)).toEqual([second.id])
    })

    it('sync drops vanished repos without jobs and keeps ones with jobs', () => {
      const store = new ProjectStore(memoryDatabase())
      const root = store.addRoot('/r')
      store.sync(root.id, ['/r/a', '/r/b'], none)
      const b = store.list().find((p) => p.name === 'b')!
      expect(store.sync(root.id, ['/r/a'], (id) => id === b.id)).toBe(false)
      expect(store.list().map((p) => p.name)).toEqual(['a', 'b'])
      expect(store.sync(root.id, ['/r/a'], none)).toBe(true)
      expect(store.list().map((p) => p.name)).toEqual(['a'])
    })

    it('hidden repos stay hidden through syncs and come back with showHidden', () => {
      const store = new ProjectStore(memoryDatabase())
      const root = store.addRoot('/r')
      store.sync(root.id, ['/r/a', '/r/b'], none)
      const a = store.list().find((p) => p.name === 'a')!
      store.hide(a.id)
      expect(store.sync(root.id, ['/r/a', '/r/b'], none)).toBe(false)
      expect(store.list().map((p) => p.name)).toEqual(['b'])
      expect(store.roots()[0]!.hiddenCount).toBe(1)
      store.showHidden(root.id)
      expect(store.list().map((p) => p.name)).toEqual(['a', 'b'])
      expect(store.roots()[0]!.hiddenCount).toBe(0)
    })

    it('removeRoot keeps projects with jobs as standalone and visible', () => {
      const store = new ProjectStore(memoryDatabase())
      const root = store.addRoot('/r')
      store.sync(root.id, ['/r/a', '/r/b'], none)
      const a = store.list().find((p) => p.name === 'a')!
      store.hide(a.id)
      store.removeRoot(root.id, (id) => id === a.id)
      expect(store.list()).toEqual([{ ...a, rootId: null }])
      expect(store.roots()).toEqual([])
    })
  })

  it('shows a hidden project again when its folder is added', () => {
    const store = new ProjectStore(memoryDatabase())
    const project = store.add('/work/app')
    store.hide(project.id)
    expect(store.add('/work/app')).toEqual(project)
    expect(store.list()).toEqual([project])
  })

  it("turns a general chat's folder into an ordinary project when it is added", () => {
    const store = new ProjectStore(memoryDatabase())
    const general = store.generalProject('/work', null)
    expect(store.add('/work')).toMatchObject({ id: general.id, name: 'work' })
    expect(store.list().map((project) => project.name)).toEqual(['work'])
    expect(store.generalProjects()).toEqual([])
  })

  it('adds nothing for a folder unlinked while it was being scanned', () => {
    const store = new ProjectStore(memoryDatabase())
    const root = store.addRoot('/work')
    store.removeRoot(root.id, () => false)
    expect(store.sync(root.id, ['/work/app'], () => false)).toBe(false)
    expect(store.list()).toEqual([])
  })
})
