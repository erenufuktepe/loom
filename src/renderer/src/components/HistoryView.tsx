import { useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react'
import type { ChatMatch, Job, Project } from '@shared/models'
import { snippetParts, useChatSearch } from '../state/chatSearch'
import { useFind } from '../state/find'
import { foundChats, historyChips, historyGroups, projectDisplayName, splitChips } from '../state/history'
import { jobLabel } from '../state/jobLabel'
import { projectColour } from '../state/projectColour'
import { useLoom } from '../state/store'
import { timeAgo } from '../state/timeAgo'
import { useNow } from '../state/useNow'
import { SearchIcon } from './Icons'
import { EmptyState, PageHead } from './Page'
import { StatusDot } from './StatusDot'

/** Repo chips that show before the rest go in a menu. */
const CHIPS = 6

/** Chats: every job, newest first, found by title, repo, branch, Jira key or what was said, or narrowed to one repo. */
export function HistoryView() {
  const jobs = useLoom((s) => s.jobs)
  const projects = useLoom((s) => s.projects)
  const generalProjects = useLoom((s) => s.generalProjects)
  const filter = useLoom((s) => s.historyFilter)
  const focus = useLoom((s) => s.historyFocus)
  const setFilter = useLoom((s) => s.setHistoryFilter)
  const newChat = useLoom((s) => s.newChat)
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const openJob = useLoom((s) => s.openJob)
  const matches = useChatSearch((s) => s.matches)
  const searching = useChatSearch((s) => s.searching)
  const searchError = useChatSearch((s) => s.error)
  const now = useNow(true, 60_000)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [focus])
  const listed = useMemo(() => [...projects, ...generalProjects], [projects, generalProjects])
  const allJobs = useMemo(() => Object.values(jobs), [jobs])
  const byId = useMemo(() => new Map(listed.map((project) => [project.id, project])), [listed])
  const repos = useMemo(() => historyChips(allJobs, listed, filter.projectId), [allJobs, listed, filter.projectId])
  const { shown: chips, more } = splitChips(repos, filter.projectId, CHIPS)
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

  const empty = () => {
    const query = filter.query.trim()
    if (!any) {
      return (
        <EmptyState title="No chats yet" action={<button className="primary" onClick={newGeneralChat}>New chat</button>}>
          Every chat and job shows here, to find by its title, repo or what was said.
        </EmptyState>
      )
    }
    if (query) {
      if (searching) return <EmptyState title="Searching the conversations…" />
      return (
        <EmptyState
          title={`Nothing matches “${query}”`}
          action={<button onClick={() => setFilter({ query: '', projectId: null })}>Show all chats</button>}
        >
          {chosen && `Only chats in ${projectDisplayName(chosen)} were searched.`}
        </EmptyState>
      )
    }
    const isRepo = chosen && projects.some((project) => project.id === chosen.id)
    return (
      <EmptyState
        title={`No chats in ${projectDisplayName(chosen) || 'this repo'} yet`}
        action={
          isRepo && (
            <button className="primary" onClick={() => newChat(chosen.id)}>
              New chat in {projectDisplayName(chosen)}
            </button>
          )
        }
      />
    )
  }

  return (
    <section className="history" onKeyDown={onArrow}>
      <PageHead title="Chats" />
      <div className="history-search">
        <SearchIcon />
        <input
          ref={input}
          type="search"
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
      </div>
      {repos.length > 0 && (
        <div className="history-chips" role="group" aria-label="Repo">
          <button className="history-chip" aria-pressed={filter.projectId === null} onClick={() => setFilter({ projectId: null })}>
            All
          </button>
          {chips.map((project) => (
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
          {more.length > 0 && (
            <select
              className="history-more"
              aria-label="More repos"
              value=""
              onChange={(event) => setFilter({ projectId: event.target.value })}
            >
              <option value="" hidden>
                {more.length} more
              </option>
              {more.map((project) => (
                <option key={project.id} value={project.id}>
                  {projectDisplayName(project)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      <div className="history-list">
        {groups.map((group) => (
          <section key={group.title} className="history-group">
            <h2>{group.title}</h2>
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
            <h2>In conversations</h2>
            {found.map(({ job, match }) => (
              <HistoryRow key={job.id} job={job} project={byId.get(job.projectId)} now={now} match={match} onOpen={() => void openFound(match)} />
            ))}
          </section>
        )}
        {searchError && <p className="history-error">Couldn't search the conversations: {searchError}</p>}
        {groups.length === 0 && found.length === 0 && !searchError && empty()}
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
  const label = jobLabel(job, undefined)
  return (
    <button
      className={`history-row${match ? ' found' : ''}${job.unread ? ' unread' : ''}`}
      style={{ '--repo-colour': projectColour(job.projectId) } as CSSProperties}
      onClick={onOpen}
      title={job.title}
    >
      <span className="history-title">{job.title}</span>
      <span className="history-repo">
        <span className="app-repo-swatch" aria-hidden />
        <span className="history-chip-name">{projectDisplayName(project)}</span>
      </span>
      <span className="history-where">{where}</span>
      <span className={`history-state ${job.status}`}>
        {/* Finished and seen is the usual case: a dot there would only be noise. */}
        {job.status !== 'idle' && <StatusDot status={job.status} title={label.line} />}
        {job.unread && job.status === 'idle' ? 'new reply' : job.status === 'idle' && job.lastOutcome === 'done' ? '' : label.short}
      </span>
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
