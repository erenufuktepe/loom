import { describe, expect, it } from 'vitest'
import type { HostState, ProjectRoot } from '@shared/models'
import { defaultGeneralRoot, placeLabel } from '../../src/renderer/src/state/general'

const root = (id: string, hostId: string | null): ProjectRoot => ({ id, name: id, path: `/${id}`, hiddenCount: 0, hostId })
const state = (hostId: string, connection: HostState['connection']): Record<string, HostState> => ({
  [hostId]: { hostId, connection, message: null },
})

describe('defaultGeneralRoot', () => {
  it('prefers a linked folder on a connected workspace', () => {
    expect(defaultGeneralRoot([root('local', null), root('remote', 'h1')], state('h1', 'connected'))).toBe('remote')
  })

  it('takes a local linked folder when the workspace is not connected', () => {
    expect(defaultGeneralRoot([root('remote', 'h1'), root('local', null)], state('h1', 'stopped'))).toBe('local')
  })

  it("falls back to Loom's own folder", () => {
    expect(defaultGeneralRoot([root('remote', 'h1')], {})).toBeNull()
    expect(defaultGeneralRoot([], {})).toBeNull()
  })
})

describe('placeLabel', () => {
  it('names the machine', () => {
    expect(placeLabel(root('repos', null), () => undefined)).toBe('repos · this computer')
    expect(placeLabel(root('src', 'h1'), () => 'alice/dev')).toBe('src · alice/dev')
  })
})
