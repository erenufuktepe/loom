import { describe, expect, it } from 'vitest'
import type { ApprovalMode } from '@shared/models'
import { ApprovalModeSetting } from '../../../src/main/settings/ApprovalModeSetting'
import { SettingsStore } from '../../../src/main/settings/SettingsStore'
import { memoryDatabase } from '../../fixtures'

describe('ApprovalModeSetting', () => {
  const setup = () => {
    const settings = new SettingsStore(memoryDatabase())
    return { settings, mode: new ApprovalModeSetting(settings) }
  }

  it('defaults to auto', () => {
    expect(setup().mode.get()).toBe('auto')
  })

  it('stores the chosen mode', () => {
    const { mode } = setup()
    mode.set('acceptEdits')
    expect(mode.get()).toBe('acceptEdits')
  })

  it('falls back to auto when the stored value is unknown', () => {
    const { settings, mode } = setup()
    settings.set(ApprovalModeSetting.KEY, 'bypassPermissions')
    expect(mode.get()).toBe('auto')
  })

  it('refuses modes it does not offer', () => {
    expect(() => setup().mode.set('bypassPermissions' as ApprovalMode)).toThrow('Unknown approval mode')
  })
})
