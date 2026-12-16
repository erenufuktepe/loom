import { APPROVAL_MODES, isApprovalMode, isEffortLevel, type ChatChoices, type EffortLevel } from '@shared/models'
import { effortsFor, isDefaultModel, modelLabel, withModel } from '../state/chatChoices'
import type { ModelsView } from '../state/store'

const EFFORT_LABELS: Record<EffortLevel, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
}

/** `<select>` values are strings: this one stands for null, Claude Code's own default. */
const DEFAULT_VALUE = ''

interface Props {
  choices: ChatChoices
  /** Undefined or loading: only Default and the chosen model are offered. */
  models: ModelsView | undefined
  onChoices(patch: Partial<ChatChoices>): void
}

/** Model, effort and mode for a conversation, in the row under its message box. */
export function ChatControls({ choices, models, onChoices }: Props) {
  const listed = models?.status === 'ready' ? models.models : []
  // Default stands for Claude Code's listed default model, so that one isn't offered twice.
  const offered = listed.filter((option) => !isDefaultModel(option))
  const unknownModel = choices.model !== null && !offered.some((option) => option.value === choices.model)
  const efforts = effortsFor(listed, choices.model)
  // A stored effort stays visible even when the list hasn't loaded or no longer has it.
  const effortOptions = choices.effort && !efforts.includes(choices.effort) ? [...efforts, choices.effort] : efforts
  const selected = listed.find((option) => option.value === choices.model)
  const mode = APPROVAL_MODES.find((entry) => entry.mode === choices.mode)

  return (
    <div className="chat-controls">
      <select
        aria-label="Model"
        title={selected?.description || (models?.status === 'error' ? `Models unavailable: ${models.message}` : 'Model')}
        value={choices.model ?? DEFAULT_VALUE}
        onChange={(event) => {
          const model = event.target.value === DEFAULT_VALUE ? null : event.target.value
          const next = withModel(choices, model, listed)
          onChoices({ model: next.model, effort: next.effort })
        }}
      >
        {/* Only older jobs still run on Claude Code's own default; new ones start on Opus. */}
        {choices.model === null && <option value={DEFAULT_VALUE}>Default</option>}
        {offered.map((option) => (
          <option key={option.value} value={option.value} title={option.description}>
            {option.displayName}
          </option>
        ))}
        {unknownModel && choices.model && <option value={choices.model}>{modelLabel(listed, choices.model)}</option>}
      </select>
      {effortOptions.length > 0 && (
        <select
          aria-label="Effort"
          title="Effort"
          value={choices.effort ?? DEFAULT_VALUE}
          onChange={(event) => {
            const value = event.target.value
            onChoices({ effort: isEffortLevel(value) ? value : null })
          }}
        >
          {choices.effort === null && <option value={DEFAULT_VALUE}>Default effort</option>}
          {effortOptions.map((level) => (
            <option key={level} value={level}>
              {EFFORT_LABELS[level]}
            </option>
          ))}
        </select>
      )}
      <select
        aria-label="Mode"
        title={mode?.hint}
        value={choices.mode}
        onChange={(event) => {
          if (isApprovalMode(event.target.value)) onChoices({ mode: event.target.value })
        }}
      >
        {APPROVAL_MODES.map((entry) => (
          <option key={entry.mode} value={entry.mode} title={entry.hint}>
            {entry.label}
          </option>
        ))}
      </select>
    </div>
  )
}
