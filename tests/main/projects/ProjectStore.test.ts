import { describe, expect, it } from 'vitest'
import { ProjectStore } from '../../../src/main/projects/ProjectStore'
import { memoryDatabase } from '../../fixtures'

describe('ProjectStore', () => {
  it('adds a folder named after its last path segment', () => {
    const store = new ProjectStore(memoryDatabase(), () => 42)
    const project = store.add('/work/api-service')
    expect(project).toMatchObject({ name: 'api-service', path: '/work/api-service', createdAt: 42 })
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
})
