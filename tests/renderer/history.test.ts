import { describe, expect, it } from 'vitest'
import type { Project } from '@shared/models'
import {
  foundChats,
  historyChips,
  historyGroups,
  historyRepos,
  projectDisplayName,
  splitChips,
  type HistoryFilter,
} from '../../src/renderer/src/state/history'
import { fakeJob } from '../fixtures'

const project = (id: string, name = id): Project => ({ id, name, path: `/r/${id}`, createdAt: 1, rootId: null, hostId: null })
const NOW = new Date(2026, 11, 18, 15, 0).getTime()
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime()
const all: HistoryFilter = { query: '', projectId: null }
const ids = (groups: ReturnType<typeof historyGroups>) => groups.flatMap((group) => group.jobs.map((job) => job.id))

describe('projectDisplayName', () => {
  it("drops a general project's prefix", () => {
    expect(projectDisplayName(project('g', 'General · work'))).toBe('work')
  })

  it('keeps a repo name as it is', () => {
    expect(projectDisplayName(project('p', 'loom'))).toBe('loom')
  })

  it('is empty for a missing project', () => {
    expect(projectDisplayName(undefined)).toBe('')
  })
})

describe('historyGroups', () => {
  const projects = [project('p1', 'loom'), project('p2', 'site'), project('g', 'General · work')]

  it('groups by day, newest first within a group', () => {
    const jobs = [
      fakeJob('earlier', { projectId: 'p1', updatedAt: at(8, 12) }),
      fakeJob('week', { projectId: 'p1', updatedAt: at(15, 12) }),
      fakeJob('yesterday', { projectId: 'p1', updatedAt: at(17, 20) }),
      fakeJob('midnight', { projectId: 'p1', updatedAt: at(18, 0) + 30 * 60_000 }),
      fakeJob('today', { projectId: 'p1', updatedAt: at(18, 14) }),
    ]
    const groups = historyGroups(jobs, projects, all, NOW)
    expect(groups.map((group) => group.title)).toEqual(['Today', 'Yesterday', 'This week', 'Earlier'])
    expect(ids(groups)).toEqual(['today', 'midnight', 'yesterday', 'week', 'earlier'])
  })

  it('leaves out jobs of projects not in the lists, even when they match', () => {
    const jobs = [fakeJob('a', { projectId: 'hidden', title: 'Fix login', updatedAt: at(18, 1) })]
    expect(historyGroups(jobs, projects, { query: 'fix', projectId: null }, NOW)).toEqual([])
  })

  describe('search', () => {
    const jobs = [
      fakeJob('title', { projectId: 'p1', title: 'Fix the login page', updatedAt: at(18, 5) }),
      fakeJob('branch', {
        projectId: 'p2',
        title: 'b',
        updatedAt: at(18, 4),
        worktree: { root: '/w', path: '/w', branch: 'abc-12-retry', baseRef: 'x' },
      }),
      fakeJob('jira', { projectId: 'p2', title: 'j', jiraKey: 'ABC-12', updatedAt: at(18, 3) }),
      fakeJob('general', { projectId: 'g', title: 'g', updatedAt: at(18, 2) }),
    ]
    const search = (query: string, projectId: string | null = null) =>
      ids(historyGroups(jobs, projects, { query, projectId }, NOW))

    it('needs every word, in any case', () => {
      expect(search('fix login')).toEqual(['title'])
      expect(search('FIX')).toEqual(['title'])
      expect(search('fix signup')).toEqual([])
    })

    it('matches the project name, branch and Jira key', () => {
      expect(search('loom')).toEqual(['title'])
      expect(search('work')).toEqual(['general'])
      expect(search('retry')).toEqual(['branch'])
      expect(search('abc-12')).toEqual(['branch', 'jira'])
    })

    it("doesn't match a general project's prefix", () => {
      expect(search('general')).toEqual([])
    })

    it('treats a query of spaces as no query', () => {
      expect(search('   ')).toEqual(['title', 'branch', 'jira', 'general'])
    })

    it('narrows to one project, combined with the query', () => {
      expect(search('', 'p2')).toEqual(['branch', 'jira'])
      expect(search('retry', 'p2')).toEqual(['branch'])
      expect(search('fix', 'p2')).toEqual([])
      expect(search('', 'gone')).toEqual([])
    })
  })
})

describe('historyRepos', () => {
  it('lists projects with jobs, most recently used first', () => {
    const p1 = project('p1')
    const p2 = project('p2')
    const jobs = [fakeJob('a', { projectId: 'p1', updatedAt: 5 }), fakeJob('b', { projectId: 'p2', updatedAt: 9 })]
    expect(historyRepos(jobs, [p1, p2, project('p3')])).toEqual([p2, p1])
  })
})

describe('historyChips', () => {
  const p1 = project('p1')
  const p2 = project('p2')
  const jobs = [fakeJob('a', { projectId: 'p1', updatedAt: 5 })]

  it('shows none with one repo and no repo picked', () => {
    expect(historyChips(jobs, [p1, p2], null)).toEqual([])
  })

  it('keeps a picked repo without jobs as a chip, so All stays reachable', () => {
    expect(historyChips(jobs, [p1, p2], 'p2')).toEqual([p2, p1])
  })

  it('still offers All (an empty list, but shown) when the picked repo is gone', () => {
    expect(historyChips(jobs, [p1, p2], 'gone')).toEqual([p1])
  })

  it('lists repos with jobs as historyRepos does when there are several', () => {
    const more = [...jobs, fakeJob('b', { projectId: 'p2', updatedAt: 9 })]
    expect(historyChips(more, [p1, p2], null)).toEqual([p2, p1])
  })
})

describe('splitChips', () => {
  const chips = ['a', 'b', 'c', 'd', 'e'].map((id) => project(id))
  const split = (picked: string | null, room: number) => {
    const { shown, more } = splitChips(chips, picked, room)
    return [shown.map((p) => p.id).join(''), more.map((p) => p.id).join('')]
  }

  it('puts the repos past the room in the menu, unless only one is left', () => {
    expect(split(null, 3)).toEqual(['abc', 'de'])
    expect(split(null, 4)).toEqual(['abcde', ''])
  })

  it('always shows the picked repo as a chip', () => {
    expect(split('e', 3)).toEqual(['abce', 'd'])
    expect(split('b', 3)).toEqual(['abc', 'de'])
  })
})

describe('foundChats', () => {
  const projects = [project('p1'), project('p2')]
  const jobs = {
    a: fakeJob('a', { projectId: 'p1', title: 'Cache', updatedAt: at(18, 1) }),
    b: fakeJob('b', { projectId: 'p2', updatedAt: at(18, 1) }),
    c: fakeJob('c', { projectId: 'p1', updatedAt: at(17, 1) }),
    hidden: fakeJob('hidden', { projectId: 'standup', updatedAt: at(18, 1) }),
  }
  const matches = ['a', 'hidden', 'b', 'deleted', 'c'].map((jobId) => ({ jobId, snippet: 'cache', matches: [], message: 1 }))
  const found = (projectId: string | null) => {
    const groups = historyGroups(Object.values(jobs), projects, { query: 'cache', projectId }, NOW)
    return foundChats(matches, jobs, projects, projectId, groups).map((chat) => chat.job.id)
  }

  it('keeps the order, without chats listed by title, hidden or deleted', () => {
    expect(found(null)).toEqual(['b', 'c'])
  })

  it('keeps to the picked repo', () => {
    expect(found('p1')).toEqual(['c'])
  })
})
