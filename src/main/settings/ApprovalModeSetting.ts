import { isApprovalMode, type ApprovalMode } from '@shared/models'
import type { SettingsStore } from './SettingsStore'

/** The permission mode new and open job sessions run in; auto unless the user picked another. */
export class ApprovalModeSetting {
  static readonly KEY = 'jobs.approvalMode'

  constructor(private readonly settings: SettingsStore) {}

  get(): ApprovalMode {
    const stored = this.settings.get<unknown>(ApprovalModeSetting.KEY)
    return isApprovalMode(stored) ? stored : 'auto'
  }

  set(mode: ApprovalMode): void {
    if (!isApprovalMode(mode)) throw new Error(`Unknown approval mode: ${String(mode)}`)
    this.settings.set(ApprovalModeSetting.KEY, mode)
  }
}
