import { describe, expect, it } from 'vitest'
import type { ChatChoices, Job, ModelOption } from '@shared/models'
import {
  effortsFor,
  modelLabel,
  settlePending,
  shownChoices,
  withChoicesOf,
  withModel,
} from '../../src/renderer/src/state/chatChoices'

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

  it('fills in medium effort when the new model has it', () => {
    expect(withModel(choices(), 'opus', models)).toEqual(choices({ model: 'opus', effort: 'medium' }))
    expect(withModel(choices({ effort: 'max' }), 'default', models)).toEqual(choices({ model: 'default', effort: 'medium' }))
  })
})

describe('modelLabel', () => {
  it('names Default, a listed model, and an unknown id as itself', () => {
    expect(modelLabel(models, null)).toBe('Default')
    expect(modelLabel(models, 'opus')).toBe('Opus')
    expect(modelLabel(models, 'claude-old-1')).toBe('claude-old-1')
    expect(modelLabel([], 'opus')).toBe('Opus')
  })
})

const job = (patch: Partial<Job> = {}): Job => ({
  id: 'j',
  projectId: 'p',
  title: 'Fix it',
  titleSource: 'auto',
  kind: 'chat',
  skill: null,
  jiraKey: null,
  worktree: null,
  sessionId: null,
  status: 'idle',
  costUsd: 0,
  turnStartedAt: null,
  lastOutcome: null,
  unread: false,
  model: null,
  effort: null,
  mode: null,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
})

describe('withChoicesOf', () => {
  it('takes only the choices from a returned job, keeping the newer status, cost and outcome', () => {
    const current = job({ status: 'idle', lastOutcome: 'done', costUsd: 2, mode: 'auto' })
    const returned = job({ status: 'running', lastOutcome: null, costUsd: 1, model: 'opus', effort: 'high', mode: 'plan' })
    expect(withChoicesOf(current, returned, { model: 'opus', effort: 'high', mode: 'plan' })).toEqual(
      job({ status: 'idle', lastOutcome: 'done', costUsd: 2, model: 'opus', effort: 'high', mode: 'plan' }),
    )
  })

  it('takes only the choices the change sent, since the others may have changed since', () => {
    const current = job({ model: 'opus', mode: 'plan' })
    const returned = job({ model: 'opus', effort: 'low', mode: 'auto' })
    expect(withChoicesOf(current, returned, { model: 'opus', effort: 'low' })).toEqual(
      job({ model: 'opus', effort: 'low', mode: 'plan' }),
    )
  })
})

describe('shownChoices', () => {
  it("shows the job's choices, with the last mode for a job that never chose one", () => {
    expect(shownChoices(job({ model: 'opus', effort: 'low' }), undefined, 'plan')).toEqual(
      choices({ model: 'opus', effort: 'low', mode: 'plan' }),
    )
  })

  it('shows a pending choice over the stored one until it is settled', () => {
    const stored = job({ model: 'opus', effort: 'low', mode: 'auto' })
    expect(shownChoices(stored, { model: 'haiku', effort: null }, 'auto')).toEqual(choices({ model: 'haiku' }))
    expect(shownChoices(stored, { mode: 'plan' }, 'auto')).toEqual(choices({ model: 'opus', effort: 'low', mode: 'plan' }))
  })
})

describe('settlePending', () => {
  it('clears the settled choices, so the stored ones show again (kept on success, reverted on failure)', () => {
    expect(settlePending({ mode: 'plan' }, { mode: 'plan' })).toBeUndefined()
    expect(settlePending({ model: 'haiku', effort: null, mode: 'plan' }, { model: 'haiku', effort: null })).toEqual({
      mode: 'plan',
    })
  })

  it('keeps a newer pick of the same choice made while the first was on its way', () => {
    expect(settlePending({ mode: 'default' }, { mode: 'plan' })).toEqual({ mode: 'default' })
  })

  it('has nothing to clear when nothing is pending', () => {
    expect(settlePending(undefined, { mode: 'plan' })).toBeUndefined()
  })
})
