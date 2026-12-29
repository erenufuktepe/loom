import { agentsLabel } from '../state/agents'
import { compareKey } from '../state/compare'
import { connectionText, costVisibleFor } from '../state/hosts'
import { jobScope, projectById, useLoom } from '../state/store'
import { BranchIcon } from './Icons'
import { HostDot } from './StatusDot'

export function StatusBar() {
  const auth = useLoom((s) => s.auth)
  const jobs = useLoom((s) => s.jobs)
  const auths = useLoom((s) => s.auths)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const all = Object.values(jobs)
  const running = all.filter((job) => job.status === 'running' || job.status === 'needs-approval').length
  const queued = all.filter((job) => job.status === 'queued').length
  const agents = useLoom((s) => Object.values(s.agents).reduce((sum, running) => sum + running.length, 0))
  // Only jobs on machines whose login shows dollars count: plan usage isn't a charge.
  const hostOf = new Map([...projects, ...generalProjects].map((project) => [project.id, project.hostId]))
  const countedJobs = all.filter((job) => costVisibleFor(auths[hostOf.get(job.projectId) ?? 'local']))
  const cost = countedJobs.reduce((sum, job) => sum + job.costUsd, 0)
  const costVisible = countedJobs.length > 0 || costVisibleFor(auths.local)
  // The open job's branch (or repo) and its changed files.
  const where = useLoom((s) => {
    const job = !s.homeOpen && s.activeJobId ? s.jobs[s.activeJobId] : undefined
    if (!job) return null
    return job.worktree?.branch ?? projectById(s, job.projectId)?.name ?? null
  })
  const changed = useLoom((s) => {
    const job = s.activeJobId ? s.jobs[s.activeJobId] : undefined
    const view = job ? s.changes[compareKey(jobScope(job))] : undefined
    return view && view.status !== 'error' ? (view.files?.length ?? null) : null
  })
  const hosts = useLoom((s) => s.hosts)
  const hostStates = useLoom((s) => s.hostStates)

  return (
    <footer className="statusbar">
      <span className="status-brand">Loom</span>
      {where && (
        <span className="status-item status-where" title={where}>
          <BranchIcon size={13} />
          <span>{where}</span>
          {changed ? ` · ${changed} changed` : ''}
        </span>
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
      <span className="status-item">
        {running} running · {agents > 0 && `${agentsLabel(agents)} · `}
        {queued} queued
      </span>
      {costVisible && (
        <span className="status-item" title="Cost reported by Claude Code across all jobs">
          ${cost.toFixed(2)}
        </span>
      )}
    </footer>
  )
}
