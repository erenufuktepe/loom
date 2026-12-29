import { describe, expect, it } from 'vitest'
import type { CoderWorkspace, Host, Project, ProjectRoot } from '@shared/models'
import { agentChoice, hostOfWorkspace, hostsToDropOnLeave } from '../../src/renderer/src/state/picker'

const workspace = (agents: string[]): CoderWorkspace => ({ workspace: 'alice/dev', status: 'running', agents })
const host = (id: string, workspace: string, agent: string | null = null): Host => ({
  id,
  kind: 'coder',
  address: workspace,
  agent,
  label: id,
})
const project = (id: string, hostId: string | null): Project => ({ id, name: id, path: `/p/${id}`, createdAt: 0, rootId: null, hostId })
const root = (id: string, hostId: string | null): ProjectRoot => ({ id, name: id, path: `/r/${id}`, hiddenCount: 0, hostId })

describe('agentChoice', () => {
  it('asks which agent when the workspace has several, before any host is added', () => {
    expect(agentChoice(workspace(['main', 'gpu']))).toEqual({ ask: true })
  })

  it('needs no agent for one agent or none', () => {
    expect(agentChoice(workspace(['main']))).toEqual({ ask: false, agent: null })
    expect(agentChoice(workspace([]))).toEqual({ ask: false, agent: null })
  })
})

describe('hostOfWorkspace', () => {
  it('finds a host already in Loom for the workspace, whatever its agent', () => {
    const hosts = [host('h1', 'bob/web'), host('h2', 'alice/dev', 'gpu')]
    expect(hostOfWorkspace(hosts, 'alice/dev')?.id).toBe('h2')
    expect(hostOfWorkspace(hosts, 'carol/x')).toBeUndefined()
  })
})

describe('hostsToDropOnLeave', () => {
  it('drops hosts the picker created that still hold no project or linked folder', () => {
    expect(hostsToDropOnLeave(['h1', 'h2', 'h3'], [project('p', 'h2')], [root('r', 'h3')])).toEqual(['h1'])
  })

  it('drops nothing it did not create', () => {
    expect(hostsToDropOnLeave([], [project('p', null)], [])).toEqual([])
  })
})
