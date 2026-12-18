import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { Job, Project } from '@shared/models'
import { historyChips, historyGroups, projectDisplayName } from '../state/history'
import { projectColour } from '../state/projectColour'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'
import { StatusDot } from './StatusDot'
import { useNow } from './useNow'

/** Chats: every job, newest first, found by title, repo, branch or Jira key, or narrowed to one repo. */
export function HistoryView() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const filter = useLoom((s) => s.historyFilter)
  const focus = useLoom((s) => s.historyFocus)
  const setFilter = useLoom((s) => s.setHistoryFilter)
  const newChat = useLoom((s) => s.newChat)
  const now = useNow(60_000)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [focus])

  const listed = useMemo(() => [...projects, ...generalProjects], [projects, generalProjects])
  const allJobs = useMemo(() => Object.values(jobs), [jobs])
  const byId = useMemo(() => new Map(listed.map((project) => [project.id, project])), [listed])
  const repos = useMemo(() => historyChips(allJobs, listed, filter.projectId), [allJobs, listed, filter.projectId])
  const groups = useMemo(() => historyGroups(allJobs, listed, filter, now), [allJobs, listed, filter, now])
  const any = allJobs.some((job) => byId.has(job.projectId))
  const chosen = filter.projectId ? byId.get(filter.projectId) : undefined

  return (
    <section className="history">
      <header className="history-head">
        <h2>Chats</h2>
        <input
          ref={input}
          type="search"
          className="history-search"
          placeholder="Search chats by title, repo, branch or Jira key"
          aria-label="Search chats"
          value={filter.query}
          onChange={(event) => setFilter({ query: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && filter.query) {
              event.preventDefault()
              setFilter({ query: '' })
            }
          }}
        />
      </header>
      {repos.length > 0 && (
        <div className="history-chips" role="group" aria-label="Repo">
          <button className="history-chip" aria-pressed={filter.projectId === null} onClick={() => setFilter({ projectId: null })}>
            All
          </button>
          {repos.map((project) => (
            <button
              key={project.id}
              className="history-chip"
              aria-pressed={filter.projectId === project.id}
              style={{ '--repo-colour': projectColour(project.id) } as CSSProperties}
              onClick={() => setFilter({ projectId: project.id })}
            >
              <span className="app-repo-swatch" aria-hidden />
              {projectDisplayName(project)}
            </button>
          ))}
        </div>
      )}
      <div className="history-list">
        {groups.map((group) => (
          <section key={group.title} className="history-group">
            <h3 className="app-group-title">{group.title}</h3>
            {group.jobs.map((job) => (
              <HistoryRow key={job.id} job={job} project={byId.get(job.projectId)} now={now} />
            ))}
          </section>
        ))}
        {groups.length === 0 && (
          <div className="muted history-empty">
            {!any
              ? 'No chats yet. Start one with New job.'
              : filter.query.trim()
                ? `Nothing matches "${filter.query.trim()}".`
                : `No chats in ${projectDisplayName(chosen) || 'this repo'} yet.`}
            {chosen && !filter.query.trim() && projects.some((project) => project.id === chosen.id) && (
              <button onClick={() => newChat(chosen.id)}>New chat in {projectDisplayName(chosen)}</button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function HistoryRow({ job, project, now }: { job: Job; project: Project | undefined; now: number }) {
  const openJob = useLoom((s) => s.openJob)
  const where = job.jiraKey ?? job.worktree?.branch
  const when = new Date(job.updatedAt)
  return (
    <button
      className="history-row"
      style={{ '--repo-colour': projectColour(job.projectId) } as CSSProperties}
      onClick={() => void openJob(job.id)}
      title={job.title}
    >
      <StatusDot status={job.status} />
      <span className="history-repo">{projectDisplayName(project)}</span>
      <span className="history-title">{job.title}</span>
      {where && <span className="history-where">{where}</span>}
      <span className="history-when" title={when.toLocaleString()}>
        {timeAgo(when.toISOString(), now)}
      </span>
    </button>
  )
}
