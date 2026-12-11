import { APPROVAL_MODES, isApprovalMode } from '@shared/models'
import { useCostVisible, useLoom } from '../state/store'

export function StatusBar() {
  const auth = useLoom((s) => s.auth)
  const jobs = useLoom((s) => s.jobs)
  const approvalMode = useLoom((s) => s.approvalMode)
  const costVisible = useCostVisible()
  const setApprovalMode = useLoom((s) => s.setApprovalMode)
  const all = Object.values(jobs)
  const running = all.filter((job) => job.status === 'running' || job.status === 'needs-approval').length
  const queued = all.filter((job) => job.status === 'queued').length
  const cost = all.reduce((sum, job) => sum + job.costUsd, 0)

  return (
    <footer className="statusbar">
      <span>
        {auth.status === 'ok' ? auth.label : 'Not logged in'}
        {auth.status === 'ok' && auth.apiKeyOverride && (
          <span className="warn" title="ANTHROPIC_API_KEY is set, so usage goes to that API key">
            {' '}
            · API key in environment
          </span>
        )}
      </span>
      <span className="spacer" />
      {approvalMode && (
        <label className="approval-mode" title={APPROVAL_MODES.find((entry) => entry.mode === approvalMode)?.hint}>
          Approvals
          <select
            value={approvalMode}
            onChange={(event) => {
              if (isApprovalMode(event.target.value)) void setApprovalMode(event.target.value).catch(() => undefined)
            }}
          >
            {APPROVAL_MODES.map((entry) => (
              <option key={entry.mode} value={entry.mode} title={entry.hint}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <span>
        {running} running · {queued} queued
      </span>
      {costVisible && <span title="Cost reported by Claude Code across all jobs">${cost.toFixed(2)}</span>}
    </footer>
  )
}
