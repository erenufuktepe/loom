import { describe, expect, it } from 'vitest'
import type { Host, HostState } from '@shared/models'
import { billedCost, connectionText, costVisibleFor, errorText, hostLabel, needsStart } from '../../src/renderer/src/state/hosts'

const hosts: Host[] = [{ id: 'h1', kind: 'coder', address: 'alice/dev', agent: null, label: 'alice/dev' }]

describe('billedCost', () => {
  const project = (id: string, hostId: string | null) => ({ id, name: id, path: id, createdAt: 0, rootId: null, hostId })
  const auth = (subscription: boolean) => ({ status: 'ok' as const, label: '', subscription, apiKeyOverride: false })
  const state = {
    jobs: { a: { projectId: 'p1', costUsd: 1 }, b: { projectId: 'p2', costUsd: 2 }, c: { projectId: 'p3', costUsd: 4 } },
    projects: [project('p1', null), project('p2', 'h1')],
    generalProjects: [project('p3', 'h2')],
  }

  it('adds up only jobs on machines known to pay by the token', () => {
    expect(billedCost({ ...state, auths: { local: auth(true), h1: auth(false), h2: { status: 'checking' } } })).toBe(2)
  })

  it('is null when nothing was billed', () => {
    expect(billedCost({ ...state, auths: { local: auth(true) } })).toBeNull()
  })
})

describe('costVisibleFor', () => {
  it('hides dollars only for a subscription login that works', () => {
    expect(costVisibleFor({ status: 'ok', label: 'Pro', subscription: true, apiKeyOverride: false })).toBe(false)
    expect(costVisibleFor({ status: 'ok', label: 'API', subscription: false, apiKeyOverride: false })).toBe(true)
  })

  it('shows dollars while unknown, checking or not logged in', () => {
    expect(costVisibleFor(undefined)).toBe(true)
    expect(costVisibleFor({ status: 'checking' })).toBe(true)
    expect(costVisibleFor({ status: 'not-logged-in' })).toBe(true)
  })
})

describe('hostLabel', () => {
  it('names this computer for null', () => {
    expect(hostLabel(hosts, null)).toBe('This computer')
  })

  it('uses the host label, falling back to the id', () => {
    expect(hostLabel(hosts, 'h1')).toBe('alice/dev')
    expect(hostLabel(hosts, 'gone')).toBe('gone')
  })
})

describe('needsStart', () => {
  const states: Record<string, HostState> = {
    a: { hostId: 'a', connection: 'stopped', message: null },
    b: { hostId: 'b', connection: 'starting', message: null },
    c: { hostId: 'c', connection: 'unreachable', message: null },
  }

  it('is true while a workspace is stopped or starting, so the Start banner stays up until it runs', () => {
    expect(needsStart(states, 'a')).toBe(true)
    expect(needsStart(states, 'b')).toBe(true)
    expect(needsStart(states, 'c')).toBe(false)
    expect(needsStart(states, null)).toBe(false)
  })
})

describe('connectionText', () => {
  it('words each connection state, and says nothing while idle', () => {
    expect(connectionText('connected')).toBe('Connected')
    expect(connectionText('connecting')).toBe('Connecting…')
    expect(connectionText('starting')).toBe('Starting…')
    expect(connectionText('stopped')).toBe('Stopped')
    expect(connectionText('unreachable')).toBe('Unreachable')
    expect(connectionText('idle')).toBe('')
  })
})

describe('errorText', () => {
  it("drops Electron's IPC wrapper from a main-process error", () => {
    const error = new Error("Error invoking remote method 'hosts.remove': Error: This machine still has repos or workspaces")
    expect(errorText(error)).toBe('This machine still has repos or workspaces')
  })

  it('keeps any other message as it is', () => {
    expect(errorText(new Error('alice/dev is stopped.'))).toBe('alice/dev is stopped.')
    expect(errorText('plain')).toBe('plain')
  })
})
