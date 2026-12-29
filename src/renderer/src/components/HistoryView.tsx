import { useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react'
import type { ChatMatch, Job, Project } from '@shared/models'
import { snippetParts, useChatSearch } from '../state/chatSearch'
import { useFind } from '../state/find'
import { foundChats, historyChips, historyGroups, projectDisplayName } from '../state/history'
import { projectColour } from '../state/projectColour'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'
import { useNow } from '../state/useNow'
import { StatusDot } from './StatusDot'

/** Chats: every job, newest first, found by title, repo, branch, Jira key or what was said, or narrowed to one repo. */
export function HistoryView() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const filter = useLoom((s) => s.historyFilter)
  const focus = useLoom((s) => s.historyFocus)
  const setFilter = useLoom((s) => s.setHistoryFilter)
  const newChat = useLoom((s) => s.newChat)
  const openJob = useLoom((s) => s.openJob)
  const matches = useChatSearch((s) => s.matches)
  const searching = useChatSearch((s) => s.searching)
  const searchError = useChatSearch((s) => s.error)
  const now = useNow(true, 60_000)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [focus])
  const chips = useRef<HTMLDivElement>(null)
  // A repo picked in the sidebar can be further down than the rows that show.
  useEffect(() => {
    chips.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [filter.projectId])

  const listed = useMemo(() => [...projects, ...generalProjects], [projects, generalProjects])
  const allJobs = useMemo(() => Object.values(jobs), [jobs])
  const byId = useMemo(() => new Map(listed.map((project) => [project.id, project])), [listed])
  const repos = useMemo(() => historyChips(allJobs, listed, filter.projectId), [allJobs, listed, filter.projectId])
  const groups = useMemo(() => historyGroups(allJobs, listed, filter, now), [allJobs, listed, filter, now])
  const found = useMemo(
    () => foundChats(matches, jobs, listed, filter.projectId, groups),
    [matches, jobs, listed, filter.projectId, groups],
  )
  const any = allJobs.some((job) => byId.has(job.projectId))
  const chosen = filter.projectId ? byId.get(filter.projectId) : undefined

  /** Opens a chat found by what was said, at that message, with the search in its find bar. */
  const openFound = ({ jobId, message }: ChatMatch) => {
    useFind.getState().open(jobId, filter.query.trim(), message)
    return openJob(jobId)
  }

  /** Enter opens the first chat listed, waiting for the conversations' answer when no title matches. */
  const openFirst = async () => {
    const first = groups[0]?.jobs[0]
    if (first) return openJob(first.id)
    await useChatSearch.getState().finish()
    // You may have typed on, or gone elsewhere, while it answered.
    const state = useLoom.getState()
    if (state.historyFilter !== filter || state.homeOpen || state.activeTab !== 'history') return
    const [answer] = foundChats(useChatSearch.getState().matches, state.jobs, listed, filter.projectId, groups)
    if (answer) await openFound(answer.match)
  }

  /** Up and Down move between the search field and the rows. */
  const onArrow = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const stops = [input.current, ...event.currentTarget.querySelectorAll<HTMLElement>('.history-row')]
    const at = stops.indexOf(event.target as HTMLElement)
    if (at < 0) return
    event.preventDefault()
    stops[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }

  return (
    <section className="history" onKeyDown={onArrow}>
      <header className="history-head">
        <h2>Chats</h2>
        <input
          ref={input}
          type="search"
          className="history-search"
          placeholder="Search by title, repo, branch, Jira key or what was said"
          aria-label="Search chats"
          value={filter.query}
          onChange={(event) => setFilter({ query: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && filter.query) {
              event.preventDefault()
              setFilter({ query: '' })
            } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              void openFirst()
            }
          }}
        />
      </header>
      {repos.length > 0 && (
        <div ref={chips} className="history-chips" role="group" aria-label="Repo">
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
              title={projectDisplayName(project)}
            >
              <span className="app-repo-swatch" aria-hidden />
              <span className="history-chip-name">{projectDisplayName(project)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="history-list">
        {groups.map((group) => (
          <section key={group.title} className="history-group">
            <h3 className="app-group-title">{group.title}</h3>
            {group.jobs.map((job) => (
              <HistoryRow
                key={job.id}
                job={job}
                project={byId.get(job.projectId)}
                now={now}
                onOpen={() => void openJob(job.id)}
              />
            ))}
          </section>
        ))}
        {found.length > 0 && (
          <section className="history-group">
            <h3 className="app-group-title">In conversations</h3>
            {found.map(({ job, match }) => (
              <HistoryRow key={job.id} job={job} project={byId.get(job.projectId)} now={now} match={match} onOpen={() => void openFound(match)} />
            ))}
          </section>
        )}
        {searchError && <div className="muted history-empty">Couldn't search the conversations: {searchError}</div>}
        {groups.length === 0 && found.length === 0 && !searchError && (
          <div className="muted history-empty">
            {!any
              ? 'No chats yet. Start one with New chat.'
              : filter.query.trim()
                ? searching
                  ? 'Searching the conversations…'
                  : `Nothing matches "${filter.query.trim()}".`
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

interface HistoryRowProps {
  job: Job
  project: Project | undefined
  now: number
  /** What was found in the conversation, shown under the title. */
  match?: ChatMatch
  onOpen(): void
}

function HistoryRow({ job, project, now, match, onOpen }: HistoryRowProps) {
  const where = job.jiraKey ?? job.worktree?.branch
  const when = new Date(job.updatedAt)
  return (
    <button
      className={`history-row${match ? ' found' : ''}`}
      style={{ '--repo-colour': projectColour(job.projectId) } as CSSProperties}
      onClick={onOpen}
      title={job.title}
    >
      <StatusDot status={job.status} />
      <span className="history-repo">{projectDisplayName(project)}</span>
      <span className="history-title">{job.title}</span>
      {where && <span className="history-where">{where}</span>}
      <span className="history-when" title={when.toLocaleString()}>
        {timeAgo(when.toISOString(), now)}
      </span>
      {match && (
        <span className="history-snippet">
          {snippetParts(match).map((part, index) => (part.found ? <mark key={index}>{part.text}</mark> : part.text))}
        </span>
      )}
    </button>
  )
}
