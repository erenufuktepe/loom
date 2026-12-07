import { describe, expect, it } from 'vitest'
import { SettingsStore } from '../../../src/main/settings/SettingsStore'
import { memoryDatabase } from '../../fixtures'

describe('SettingsStore', () => {
  it('stores, overwrites and deletes JSON values', () => {
    const settings = new SettingsStore(memoryDatabase())
    expect(settings.get('a')).toBeNull()
    settings.set('a', { x: 1 })
    settings.set('a', { x: 2 })
    expect(settings.get('a')).toEqual({ x: 2 })
    settings.delete('a')
    expect(settings.get('a')).toBeNull()
  })
})
