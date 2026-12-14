import type { ApprovalMode, ChatChoices, EffortLevel, Job, ModelOption } from '@shared/models'

/** Claude Code lists its default model under this value; it's the same choice as no model. */
const DEFAULT_MODEL = 'default'

/** The effort levels a model supports; for null (Default), those of the model Claude Code lists as default. */
export function effortsFor(models: ModelOption[], model: string | null): EffortLevel[] {
  return models.find((option) => option.value === (model ?? DEFAULT_MODEL))?.efforts ?? []
}

/** Choices with another model, dropping an effort that model doesn't support. */
export function withModel(choices: ChatChoices, model: string | null, models: ModelOption[]): ChatChoices {
  const effort = choices.effort && effortsFor(models, model).includes(choices.effort) ? choices.effort : null
  return { ...choices, model, effort }
}

/** What the Model dropdown shows: `Default` for null, the raw id for a model the machine doesn't list. */
export function modelLabel(models: ModelOption[], value: string | null): string {
  if (value === null) return 'Default'
  return models.find((option) => option.value === value)?.displayName ?? value
}

export const isDefaultModel = (option: ModelOption) => option.value === DEFAULT_MODEL

/**
 * A job with the choices of the job `jobs.setChoices` returned. Only the choices: that job was read before the
 * session applied them, so its status, cost and outcome can be older than the ones job events brought since.
 */
export function withChoicesOf(current: Job, returned: Job): Job {
  return { ...current, model: returned.model, effort: returned.effort, mode: returned.mode }
}

/** What a job's dropdowns show: picks still on their way first, then its stored choices (null mode: the last one). */
export function shownChoices(job: Job, pending: Partial<ChatChoices> | undefined, lastMode: ApprovalMode): ChatChoices {
  return { model: job.model, effort: job.effort, mode: job.mode ?? lastMode, ...pending }
}

/**
 * The picks still pending once `patch` is answered, whether applied or refused: its choices go, unless a newer pick
 * of the same choice replaced them meanwhile. Undefined when none are left.
 */
export function settlePending(
  pending: Partial<ChatChoices> | undefined,
  patch: Partial<ChatChoices>,
): Partial<ChatChoices> | undefined {
  if (!pending) return undefined
  const left = Object.fromEntries(
    Object.entries(pending).filter(([key, value]) => !(key in patch) || patch[key as keyof ChatChoices] !== value),
  ) as Partial<ChatChoices>
  return Object.keys(left).length > 0 ? left : undefined
}
