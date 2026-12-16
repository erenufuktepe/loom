import { describe, expect, it } from 'vitest'
import type { ApprovalMode, EffortLevel } from '@shared/models'
import { ChatChoicesSetting } from '../../../src/main/settings/ChatChoicesSetting'
import { SettingsStore } from '../../../src/main/settings/SettingsStore'
import { memoryDatabase } from '../../fixtures'

describe('ChatChoicesSetting', () => {
  const setup = () => {
    const settings = new SettingsStore(memoryDatabase())
    return { settings, choices: new ChatChoicesSetting(settings) }
  }

  it('starts on Opus at medium effort in auto mode', () => {
    expect(setup().choices.get()).toEqual({ model: 'opus', effort: 'medium', mode: 'auto' })
  })

  it("moves choices stored on Claude Code's default to Opus at medium effort", () => {
    const { settings, choices } = setup()
    settings.set(ChatChoicesSetting.KEY, { model: null, effort: null, mode: 'plan' })
    expect(choices.get()).toEqual({ model: 'opus', effort: 'medium', mode: 'plan' })
  })

  it('keeps no effort for a model picked without one', () => {
    const { choices } = setup()
    choices.set({ model: 'haiku', effort: null, mode: 'auto' })
    expect(choices.get()).toEqual({ model: 'haiku', effort: null, mode: 'auto' })
  })

  it('stores the last choices', () => {
    const { choices } = setup()
    choices.set({ model: 'opus', effort: 'high', mode: 'plan' })
    expect(choices.get()).toEqual({ model: 'opus', effort: 'high', mode: 'plan' })
  })

  it('falls back to the old approval mode setting when no choices are stored', () => {
    const { settings, choices } = setup()
    settings.set('jobs.approvalMode', 'acceptEdits')
    expect(choices.get()).toEqual({ model: 'opus', effort: 'medium', mode: 'acceptEdits' })
  })

  it('reads unknown stored values as defaults', () => {
    const { settings, choices } = setup()
    settings.set('jobs.approvalMode', 'default')
    settings.set(ChatChoicesSetting.KEY, { model: 42, effort: 'huge', mode: 'bypassPermissions' })
    expect(choices.get()).toEqual({ model: 'opus', effort: 'medium', mode: 'default' })
  })

  it('refuses modes and efforts it does not offer', () => {
    const { choices } = setup()
    expect(() => choices.set({ model: null, effort: null, mode: 'bypassPermissions' as ApprovalMode })).toThrow(
      'Unknown approval mode',
    )
    expect(() => choices.set({ model: null, effort: 'huge' as EffortLevel, mode: 'auto' })).toThrow('Unknown effort')
  })
})
