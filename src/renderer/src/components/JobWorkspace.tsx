import { useState, type CSSProperties } from 'react'
import type { Job, PullRequest } from '@shared/models'
import { hostLabel } from '../state/hosts'
import { projectColour } from '../state/projectColour'
import { projectById, useCostVisible, useLoom } from '../state/store'
import { jobPullRequest, OPEN_PR_PROMPT } from '../state/workspace'
import { ExternalIcon, PanelRightIcon } from './Icons'
import { JiraChip, JobConversation, JobTitle } from './JobConversation'
import { MenuItem, MoreMenu } from './Menu'
import { WorkPane } from './WorkPane'

const ACTIVE: Job['status'][] = ['running', 'queued', 'needs-approval']
// One array for good: a selector returning a new one each time re-renders forever.
const NO_PRS: PullRequest[] = []

/** A job in the home layout: its header, the conversation, and beside it the Work pane with its changes and files. */
export function JobWorkspace({ jobId }: { jobId: string }) {
  const job = useLoom((s) => s.jobs[jobId])
  const general = useLoom((s) => s.generalProjects.some((project) => project.id === job?.projectId))
  const paneOpen = useLoom((s) => s.workPaneOpen)
  if (!job) return <div className="empty">This job no longer exists.</div>
  // A general chat runs above your repos, so it has no changes of its own to show.
  const withPane = paneOpen && !general
  return (
    <section className="job-workspace">
      <WorkspaceHeader job={job} canShowPane={!general} />
      <div className={withPane ? 'workspace-body split' : 'workspace-body'}>
        <section className="job-view workspace-chat" aria-label="Conversation">
          <JobConversation jobId={jobId} />
        </section>
        {withPane && <WorkPane job={job} />}
      </div>
    </section>
  )
}

/** What the job is, where it runs, and what you do with it: the PR first, the rest quiet. How it's doing is `StatusLine`'s. */
function WorkspaceHeader({ job, canShowPane }: { job: Job; canShowPane: boolean }) {
  const project = useLoom((s) => projectById(s, job.projectId))
  const hosts = useLoom((s) => s.hosts)
  const jiraSiteUrl = useLoom((s) => (s.jira?.state === 'connected' ? s.jira.site.url : null))
  const card = useLoom((s) =>
    s.jiraCards.status === 'ready' ? s.jiraCards.cards.find((candidate) => candidate.key === job.jiraKey) : undefined,
  )
  const mine = useLoom((s) => (s.pullRequests?.state === 'ok' ? s.pullRequests.mine : NO_PRS))
  const costVisible = useCostVisible(project?.hostId ?? null)
  const paneOpen = useLoom((s) => s.workPaneOpen)
  const toggleWorkPane = useLoom((s) => s.toggleWorkPane)
  const send = useLoom((s) => s.send)
  // The job whose title is being edited; by id, so switching jobs never edits the next one.
  const [renaming, setRenaming] = useState<string | null>(null)
  const pr = jobPullRequest(job, mine)
  const canOpenPr = job.status === 'idle'
  const colour = { '--repo': project ? projectColour(project.id) : undefined } as CSSProperties
  const paneLabel = paneOpen ? 'Hide changes' : 'Show changes'

  return (
    <header className="workspace-head">
      <div className="workspace-titles">
        <JobTitle
          jobId={job.id}
          title={job.title}
          renaming={renaming === job.id}
          onRename={(on) => setRenaming(on ? job.id : null)}
        />
        <div className="workspace-meta">
          <span className="workspace-repo" style={colour}>
            {project?.name}
          </span>
          {job.worktree && (
            <code title={`${job.worktree.branch}\nfrom ${shortRef(job.worktree.baseRef)}\nin ${job.worktree.root}`}>
              {job.worktree.branch}
            </code>
          )}
          {project?.hostId && <span>{hostLabel(hosts, project.hostId)}</span>}
          {job.jiraKey && (
            <JiraChip jiraKey={job.jiraKey} siteUrl={jiraSiteUrl} label={card ? `${job.jiraKey} ${card.status}` : undefined} />
          )}
          {costVisible && <span title="What this job has cost">${job.costUsd.toFixed(2)}</span>}
        </div>
      </div>
      {pr ? (
        <a className="button-link" href={pr.url} target="_blank" rel="noreferrer" title={pr.title}>
          PR #{pr.number}
          <ExternalIcon size={14} />
        </a>
      ) : (
        job.worktree && (
          <button
            className={canOpenPr ? 'primary' : undefined}
            onClick={() => void send(job.id, OPEN_PR_PROMPT)}
            disabled={!canOpenPr}
            title={canOpenPr ? 'Ask Claude to push the branch and open a draft PR' : 'Once the job has finished'}
          >
            Open PR
          </button>
        )
      )}
      <JobMenu job={job} onRename={() => setRenaming(job.id)} />
      {canShowPane && (
        <button
          className="icon-button"
          onClick={toggleWorkPane}
          aria-pressed={paneOpen}
          aria-label={paneLabel}
          title={paneLabel}
        >
          <PanelRightIcon size={18} />
        </button>
      )}
    </header>
  )
}

/** What you rarely do with a job, behind one button. */
function JobMenu({ job, onRename }: { job: Job; onRename(): void }) {
  const openFolder = useLoom((s) => s.openFolder)
  const saveConversation = useLoom((s) => s.saveConversation)
  const removeJob = useLoom((s) => s.removeJob)
  return (
    <MoreMenu label="More for this job">
      <MenuItem onPick={onRename}>Rename</MenuItem>
      <MenuItem onPick={() => void openFolder(job.id)}>Open folder</MenuItem>
      <MenuItem onPick={() => void saveConversation(job.id)}>Save conversation…</MenuItem>
      {/* A working job is stopped first. */}
      {!ACTIVE.includes(job.status) && (
        <MenuItem
          confirm="Click again to delete"
          title={job.worktree ? 'Its worktree goes too; its branch is kept' : 'Its conversation goes too'}
          onPick={() => void removeJob(job.id)}
        >
          Delete job
        </MenuItem>
      )}
    </MoreMenu>
  )
}

/** A commit id is shortened like git does; a branch name stays whole. */
function shortRef(ref: string): string {
  return /^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 7) : ref
}
