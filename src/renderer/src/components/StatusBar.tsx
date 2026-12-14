import { APPROVAL_MODES, isApprovalMode } from '@shared/models'
import { compareKey } from '../state/compare'
import { connectionText, costVisibleFor } from '../state/hosts'
import { useLoom, workScope } from '../state/store'
import { BranchIcon } from './Icons'
import { HostDot } from './StatusDot'

export function StatusBar() {
  const auth = useLoom((s) => s.auth)
  const jobs = useLoom((s) => s.jobs)
  const approvalMode = useLoom((s) => s.approvalMode)
  const auths = useLoom((s) => s.auths)
  const projects = useLoom((s) => s.projects)
  const setApprovalMode = useLoom((s) => s.setApprovalMode)
  const all = Object.values(jobs)
  const running = all.filter((job) => job.status === 'running' || job.status === 'needs-approval').length
  const queued = all.filter((job) => job.status === 'queued').length
  // Only jobs on machines whose login shows dollars count: plan usage isn't a charge.
  const hostOf = new Map(projects.map((project) => [project.id, project.hostId]))
  const countedJobs = all.filter((job) => costVisibleFor(auths[hostOf.get(job.projectId) ?? 'local']))
  const cost = countedJobs.reduce((sum, job) => sum + job.costUsd, 0)
  const costVisible = countedJobs.length > 0 || costVisibleFor(auths.local)
  const where = useLoom((s) => {
    const job = s.activeJobId ? s.jobs[s.activeJobId] : undefined
    if (job?.worktree) return job.worktree.branch
    const projectId = job?.projectId ?? s.activeProjectId
    return s.projects.find((p) => p.id === projectId)?.name ?? null
  })
  const changed = useLoom((s) => {
    const scope = workScope(s)
    const view = scope ? s.changes[compareKey(scope)] : undefined
    return view && view.status !== 'error' ? (view.files?.length ?? null) : null
  })
  const setSideView = useLoom((s) => s.setSideView)
  const hosts = useLoom((s) => s.hosts)
  const hostStates = useLoom((s) => s.hostStates)

  return (
    <footer className="statusbar">
      <span className="status-brand">Loom</span>
      {where && (
        <button className="status-item" onClick={() => setSideView('scm')} title="Show Source Control">
          <BranchIcon size={13} />
          {where}
          {changed ? ` · ${changed} changed` : ''}
        </button>
      )}
      <span className="status-item">
        {auth.status === 'ok' ? auth.label : 'Not logged in'}
        {auth.status === 'ok' && auth.apiKeyOverride && (
          <span className="warn" title="ANTHROPIC_API_KEY is set, so usage goes to that API key">
            {' '}
            · API key in environment
          </span>
        )}
      </span>
      {hosts.map((host) => {
        const state = hostStates[host.id]
        // Idle = no connection open and nothing wrong: not worth a place in the bar.
        if (!state || state.connection === 'idle') return null
        return (
          <span key={host.id} className="status-item" title={state.message ?? host.workspace}>
            <HostDot connection={state.connection} />
            {host.label} · {connectionText(state.connection)}
          </span>
        )
      })}
      <span className="spacer" />
      {approvalMode && (
        <label className="approval-mode status-item" title={APPROVAL_MODES.find((entry) => entry.mode === approvalMode)?.hint}>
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
      <span className="status-item">
        {running} running · {queued} queued
      </span>
      {costVisible && (
        <span className="status-item" title="Cost reported by Claude Code across all jobs">
          ${cost.toFixed(2)}
        </span>
      )}
    </footer>
  )
}
