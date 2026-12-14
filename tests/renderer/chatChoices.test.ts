import { describe, expect, it } from 'vitest'
import type { ChatChoices, ModelOption } from '@shared/models'
import { effortsFor, modelLabel, withModel } from '../../src/renderer/src/state/chatChoices'

const model = (value: string, efforts: ModelOption['efforts'], displayName = value): ModelOption => ({
  value,
  displayName,
  description: '',
  efforts,
})
const models = [
  model('default', ['low', 'medium', 'high'], 'Default (recommended)'),
  model('opus', ['low', 'medium', 'high', 'xhigh', 'max'], 'Opus'),
  model('haiku', [], 'Haiku'),
]
const choices = (patch: Partial<ChatChoices> = {}): ChatChoices => ({ model: null, effort: null, mode: 'auto', ...patch })

describe('effortsFor', () => {
  it('gives the chosen model its effort levels', () => {
    expect(effortsFor(models, 'opus')).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(effortsFor(models, 'haiku')).toEqual([])
  })

  it('gives Default the efforts of the model Claude Code lists as default', () => {
    expect(effortsFor(models, null)).toEqual(['low', 'medium', 'high'])
    expect(effortsFor([model('opus', ['low'])], null)).toEqual([])
  })

  it('knows no efforts for a model the machine does not list', () => {
    expect(effortsFor(models, 'claude-old-1')).toEqual([])
    expect(effortsFor([], 'opus')).toEqual([])
  })
})

describe('withModel', () => {
  it('keeps an effort the new model supports', () => {
    expect(withModel(choices({ model: 'opus', effort: 'high' }), null, models)).toEqual(choices({ effort: 'high' }))
  })

  it('clears an effort the new model does not support', () => {
    expect(withModel(choices({ model: 'opus', effort: 'max' }), 'haiku', models)).toEqual(choices({ model: 'haiku' }))
    expect(withModel(choices({ effort: 'medium', mode: 'plan' }), 'claude-old-1', models)).toEqual(
      choices({ model: 'claude-old-1', mode: 'plan' }),
    )
  })

  it('leaves no effort as it is', () => {
    expect(withModel(choices(), 'opus', models)).toEqual(choices({ model: 'opus' }))
  })
})

describe('modelLabel', () => {
  it('names Default, a listed model, and an unknown id as itself', () => {
    expect(modelLabel(models, null)).toBe('Default')
    expect(modelLabel(models, 'opus')).toBe('Opus')
    expect(modelLabel(models, 'claude-old-1')).toBe('claude-old-1')
  })
})
