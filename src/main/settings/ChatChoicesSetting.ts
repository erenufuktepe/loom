import {
  isApprovalMode,
  isEffortLevel,
  STARTING_EFFORT,
  STARTING_MODEL,
  type ApprovalMode,
  type ChatChoices,
} from '@shared/models'
import type { SettingsStore } from './SettingsStore'

/** The model, effort and mode a new job starts with: the last ones a job was created or changed with. */
export class ChatChoicesSetting {
  static readonly KEY = 'jobs.lastChoices'
  /** Where the status bar kept the one mode for all jobs; still the starting mode until choices are stored. */
  static readonly OLD_MODE_KEY = 'jobs.approvalMode'

  constructor(private readonly settings: SettingsStore) {}

  get(): ChatChoices {
    const stored = this.settings.get<unknown>(ChatChoicesSetting.KEY)
    const choices = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
    // No model stored, or Claude Code's default from before Loom picked one: Opus, with its starting effort.
    const model = typeof choices.model === 'string' ? choices.model : STARTING_MODEL
    return {
      model,
      effort: isEffortLevel(choices.effort) ? choices.effort : model === STARTING_MODEL ? STARTING_EFFORT : null,
      mode: isApprovalMode(choices.mode) ? choices.mode : this.oldMode(),
    }
  }

  set(choices: ChatChoices): void {
    assertChoices(choices)
    this.settings.set<ChatChoices>(ChatChoicesSetting.KEY, {
      model: choices.model,
      effort: choices.effort,
      mode: choices.mode,
    })
  }

  private oldMode(): ApprovalMode {
    const stored = this.settings.get<unknown>(ChatChoicesSetting.OLD_MODE_KEY)
    return isApprovalMode(stored) ? stored : 'auto'
  }
}

/** Throws on a mode or effort Loom doesn't offer; fields left out aren't checked. */
export function assertChoices(choices: Partial<ChatChoices>): void {
  if (choices.mode !== undefined && !isApprovalMode(choices.mode)) {
    throw new Error(`Unknown approval mode: ${String(choices.mode)}`)
  }
  if (choices.effort !== undefined && choices.effort !== null && !isEffortLevel(choices.effort)) {
    throw new Error(`Unknown effort level: ${String(choices.effort)}`)
  }
  if (choices.model !== undefined && choices.model !== null && typeof choices.model !== 'string') {
    throw new Error('A model is a name')
  }
}
