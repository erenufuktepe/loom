import { useLoom } from '../state/store'

export function StatusBar() {
  const auth = useLoom((s) => s.auth)
  const jobs = useLoom((s) => s.jobs)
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
      <span>
        {running} running · {queued} queued
      </span>
      <span title="Cost reported by Claude Code across all jobs">${cost.toFixed(2)}</span>
    </footer>
  )
}
