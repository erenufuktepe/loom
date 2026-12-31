import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '@shared/models'
import { paletteItems, runShortcut } from '../../src/renderer/src/state/commands'
import { useFind } from '../../src/renderer/src/state/find'
import { useOverlay } from '../../src/renderer/src/state/overlay'
import { useLoom, type LoomState } from '../../src/renderer/src/state/store'
import { fakeJob } from '../fixtures'

const NOW = 1_000_000
const initial = useLoom.getState()
const project = (id: string) => ({ id, name: `repo-${id}`, hostId: null }) as Project
const items = () => paletteItems(useLoom.getState(), 'modern', NOW)
const ids = () => items().map((item) => item.id)
const run = (id: string) => items().find((item) => item.id === id)!.run()

const openJob = vi.fn(() => Promise.resolve())
const activateTab = vi.fn()

function given(state: Partial<LoomState>) {
  useLoom.setState({ projects: [project('p')], openJob, activateTab, ...state })
}

const jobs = {
  old: fakeJob('old', { status: 'idle', updatedAt: NOW - 50 }),
  run: fakeJob('run', { status: 'running', updatedAt: NOW - 40, turnStartedAt: NOW - 40 }),
  ask: fakeJob('ask', { status: 'needs-approval', updatedAt: NOW - 30 }),
  ask2: fakeJob('ask2', { status: 'needs-approval', updatedAt: NOW - 60 }),
}

beforeEach(() => vi.useFakeTimers({ now: NOW }))
afterEach(() => {
  vi.useRealTimers()
  useLoom.setState(initial, true)
  useOverlay.getState().close()
  vi.clearAllMocks()
})

describe('paletteItems', () => {
  it('lists jobs needing you, then working, then recent', () => {
    given({ jobs })
    expect(ids().filter((id) => id.startsWith('job:'))).toEqual(['job:ask', 'job:ask2', 'job:run', 'job:old'])
  })

  it('leaves older jobs to the search', () => {
    given({ jobs: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`j${i}`, fakeJob(`j${i}`, { updatedAt: i })])) })
    const rows = items().filter((item) => item.group === 'Jobs')
    expect(rows).toHaveLength(12)
    expect(rows.filter((item) => !item.searchOnly)).toHaveLength(8)
  })

  it('offers only what can be done now', () => {
    given({ jobs: {}, projects: [] })
    expect(ids()).not.toEqual(expect.arrayContaining(['page:new-job']))
    for (const id of ['action:needs-you', 'action:close-tab', 'action:work-pane', 'action:refresh-jira']) {
      expect(ids()).not.toContain(id)
    }
    given({ jobs, homeOpen: false, activeJobId: 'run', activeTab: 'job:run', tabs: [{ kind: 'job', jobId: 'run' }] })
    for (const id of ['action:needs-you', 'action:close-tab', 'action:work-pane']) expect(ids()).toContain(id)
    expect(items().find((item) => item.id === 'action:stop:run')?.searchOnly).toBe(false)
    expect(items().find((item) => item.id === 'action:stop:ask')?.searchOnly).toBe(true)
  })

  it("doesn't open a job deleted since the palette opened", () => {
    given({ jobs })
    const row = items().find((item) => item.id === 'job:old')!
    given({ jobs: {} })
    row.run()
    expect(openJob).not.toHaveBeenCalled()
  })

  it("offers a repo's files to the search", () => {
    const showFiles = vi.fn()
    given({ jobs: {}, showFiles })
    expect(items().find((item) => item.id === 'files:p')).toMatchObject({ label: 'Browse files in repo-p', searchOnly: true })
    run('files:p')
    expect(showFiles).toHaveBeenCalledWith('p')
  })

  it('finds in and saves the conversation on screen', () => {
    const saveConversation = vi.fn(() => Promise.resolve())
    given({ jobs, homeOpen: true, activeJobId: 'old', saveConversation })
    expect(ids()).not.toContain('action:find')
    runShortcut({ id: 'find' })
    expect(useFind.getState().jobId).toBeNull()
    given({ homeOpen: false })
    run('action:save-conversation')
    expect(saveConversation).toHaveBeenCalledWith('old')
    run('action:find')
    expect(useFind.getState().jobId).toBe('old')
    useFind.getState().close()
  })

  it('opens the shortcuts dialog', () => {
    given({})
    run('action:shortcuts')
    expect(useOverlay.getState().open).toBe('shortcuts')
  })
})

describe('runShortcut', () => {
  it('goes round the jobs that need you', () => {
    given({ jobs })
    runShortcut({ id: 'needs-you' })
    expect(openJob).toHaveBeenLastCalledWith('ask')
    given({ jobs, homeOpen: false, activeJobId: 'ask' })
    runShortcut({ id: 'needs-you' })
    expect(openJob).toHaveBeenLastCalledWith('ask2')
    given({ jobs, homeOpen: false, activeJobId: 'ask2' })
    runShortcut({ id: 'needs-you' })
    expect(openJob).toHaveBeenLastCalledWith('ask')
  })

  it('switches tabs, and goes back to the one Home covers', () => {
    const tabs: LoomState['tabs'] = [{ kind: 'board' }, { kind: 'watch' }, { kind: 'repos' }]
    given({ tabs, activeTab: 'repos', homeOpen: false })
    runShortcut({ id: 'next-tab' })
    expect(activateTab).toHaveBeenLastCalledWith('board')
    runShortcut({ id: 'previous-tab' })
    expect(activateTab).toHaveBeenLastCalledWith('watch')
    runShortcut({ id: 'tab-number', digit: 1 })
    expect(activateTab).toHaveBeenLastCalledWith('board')
    given({ homeOpen: true })
    runShortcut({ id: 'next-tab' })
    expect(activateTab).toHaveBeenLastCalledWith('repos')
  })
})
