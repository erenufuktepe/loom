import { describe, expect, it } from 'vitest'
import type { Host, HostState } from '@shared/models'
import { costVisibleFor, hostLabel, isStopped } from '../../src/renderer/src/state/hosts'

const hosts: Host[] = [{ id: 'h1', kind: 'coder', workspace: 'alice/dev', agent: null, label: 'alice/dev' }]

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

describe('isStopped', () => {
  const states: Record<string, HostState> = {
    a: { hostId: 'a', connection: 'stopped', message: null },
    b: { hostId: 'b', connection: 'connected', message: null },
  }

  it('is true only for a stopped host', () => {
    expect(isStopped(states, 'a')).toBe(true)
    expect(isStopped(states, 'b')).toBe(false)
    expect(isStopped(states, 'zzz')).toBe(false)
    expect(isStopped(states, null)).toBe(false)
  })
})
