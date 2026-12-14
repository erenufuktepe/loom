import type { ChatChoices, EffortLevel, ModelOption } from '@shared/models'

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
