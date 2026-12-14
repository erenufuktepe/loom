import { describe, expect, it } from 'vitest'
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

  it('removes a project', () => {
    const store = new ProjectStore(memoryDatabase())
    const project = store.add('/x/a')
    store.remove(project.id)
    expect(store.get(project.id)).toBeNull()
  })

  describe('linked folders', () => {
    const none = () => false

    it('adds a root once per path', () => {
      const store = new ProjectStore(memoryDatabase())
      const root = store.addRoot('/r')
      expect(store.addRoot('/r').id).toBe(root.id)
      expect(store.roots()).toEqual([{ id: root.id, name: 'r', path: '/r', hiddenCount: 0 }])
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
})
