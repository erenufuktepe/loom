import { STARTING_EFFORT, type ApprovalMode, type ChatChoices, type EffortLevel, type Job, type ModelOption } from '@shared/models'

/** Claude Code lists its default model under this value; it's the same choice as no model. */
const DEFAULT_MODEL = 'default'

/** The effort levels a model supports; for null (Default), those of the model Claude Code lists as default. */
export function effortsFor(models: ModelOption[], model: string | null): EffortLevel[] {
  return models.find((option) => option.value === (model ?? DEFAULT_MODEL))?.efforts ?? []
}

/** Choices with another model: an effort it doesn't support becomes medium where it has that, else none. */
export function withModel(choices: ChatChoices, model: string | null, models: ModelOption[]): ChatChoices {
  const supported = effortsFor(models, model)
  const effort =
    choices.effort && supported.includes(choices.effort)
      ? choices.effort
      : supported.includes(STARTING_EFFORT)
        ? STARTING_EFFORT
        : null
  return { ...choices, model, effort }
}

/** What the Model dropdown shows: `Default` for null; for a model not listed (yet), its alias as a name or its raw id. */
export function modelLabel(models: ModelOption[], value: string | null): string {
  if (value === null) return 'Default'
  return models.find((option) => option.value === value)?.displayName ?? (/^[a-z]+$/.test(value) ? value[0]!.toUpperCase() + value.slice(1) : value)
}

export const isDefaultModel = (option: ModelOption) => option.value === DEFAULT_MODEL

/**
 * A job with the choices `patch` sent, as the job `jobs.setChoices` returned them. Only those: that job was read
 * before the session applied them, so its other choices, status, cost and outcome can be older than the ones later
 * replies and job events brought since.
 */
export function withChoicesOf(current: Job, returned: Job, patch: Partial<ChatChoices>): Job {
  const job = { ...current }
  if ('model' in patch) job.model = returned.model
  if ('effort' in patch) job.effort = returned.effort
  if ('mode' in patch) job.mode = returned.mode
  return job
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
