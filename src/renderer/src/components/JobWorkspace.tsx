import { useId, useRef, useState, type CSSProperties } from 'react'
import type { FileChange, Job, PullRequest } from '@shared/models'
import { compareKey, STATUS_LETTER } from '../state/compare'
import { fileName } from '../state/editors'
import { hostLabel, needsStart } from '../state/hosts'
import { projectColour } from '../state/projectColour'
import { jobScope, projectById, scopeHostId, useCostVisible, useLoom } from '../state/store'
import { filterFiles, jobPullRequest, NO_SELECTION, OPEN_PR_PROMPT, workKey } from '../state/workspace'
import { ConfirmButton } from './ConfirmButton'
import { DiffPane } from './DiffPane'
import { FileIcon } from './FileIcon'
import { FilePane } from './FilePane'
import { ExternalIcon, MoreIcon, PanelRightIcon } from './Icons'
import { JiraChip, JobConversation, JobTitle } from './JobConversation'
import { StoppedBanner } from './StoppedBanner'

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
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  const then = (act: () => void) => () => {
    menu.current?.hidePopover()
    act()
  }
  return (
    <>
      <button className="icon-button" popoverTarget={id} aria-label="More" title="More">
        <MoreIcon size={18} />
      </button>
      <div ref={menu} id={id} className="job-menu" popover="auto" role="group" aria-label="More for this job">
        <button className="ghost" onClick={then(onRename)}>
          Rename
        </button>
        <button className="ghost" onClick={then(() => void openFolder(job.id))}>
          Open folder
        </button>
        <button className="ghost" onClick={then(() => void saveConversation(job.id))}>
          Save conversation…
        </button>
        {/* A working job is stopped first. */}
        {!ACTIVE.includes(job.status) && (
          <ConfirmButton
            label="Delete job"
            confirmLabel="Click again to delete"
            title={job.worktree ? 'Its worktree goes too; its branch is kept' : 'Its conversation goes too'}
            className="ghost"
            onConfirm={async () => {
              menu.current?.hidePopover()
              await removeJob(job.id)
            }}
          />
        )}
      </div>
    </>
  )
}

function WorkPane({ job }: { job: Job }) {
  const selection = useLoom((s) => s.workSelection[job.id] ?? NO_SELECTION)
  const scope = jobScope(job)
  const key = compareKey(scope)
  const changes = useLoom((s) => s.changes[key])
  const showWorkPane = useLoom((s) => s.showWorkPane)
  const loadChanges = useLoom((s) => s.loadChanges)
  const loadFiles = useLoom((s) => s.loadFiles)
  const hostId = useLoom((s) => scopeHostId(s, scope))
  const count = changes?.status === 'ready' ? changes.files.length : undefined
  const refresh = () => void (selection.pane === 'changes' ? loadChanges(scope) : loadFiles(scope))

  return (
    <section className="work-pane" aria-label="Work">
      <div className="work-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={selection.pane === 'changes'}
          className={selection.pane === 'changes' ? 'on' : ''}
          onClick={() => showWorkPane(job.id, 'changes')}
        >
          Changes{count !== undefined && <span className="work-count">{count}</span>}
        </button>
        <button
          role="tab"
          aria-selected={selection.pane === 'files'}
          className={selection.pane === 'files' ? 'on' : ''}
          onClick={() => showWorkPane(job.id, 'files')}
        >
          Files
        </button>
        <button className="ghost work-refresh" onClick={refresh} title="Read the list again" aria-label="Read the list again">
          ↻
        </button>
      </div>
      <StoppedBanner hostId={hostId} onStarted={refresh} />
      <div className="work-body">
        {selection.pane === 'changes' ? <ChangeList job={job} /> : <FileList job={job} />}
        <div className="work-view">
          {selection.path === null ? (
            <p className="editor-note">
              {selection.pane === 'changes' ? 'Pick a changed file to see its diff.' : 'Pick a file to open it.'}
            </p>
          ) : selection.pane === 'changes' ? (
            <DiffPane tabId={workKey(job.id)} scope={scope} path={selection.path} />
          ) : (
            <FilePane tabId={workKey(job.id)} scope={scope} path={selection.path} />
          )}
        </div>
      </div>
    </section>
  )
}

function ChangeList({ job }: { job: Job }) {
  const scope = jobScope(job)
  const view = useLoom((s) => s.changes[compareKey(scope)])
  const stopped = useLoom((s) => needsStart(s.hostStates, scopeHostId(s, scope)))
  const selected = useLoom((s) => s.workSelection[job.id]?.path ?? null)
  const select = useLoom((s) => s.selectWorkFile)
  const files = view?.status === 'error' ? undefined : view?.files
  return (
    <div className="work-list">
      {view?.status === 'error' && !stopped && <p className="side-note error-text">{view.message}</p>}
      {!files && view?.status !== 'error' && !stopped && <p className="side-note">Reading changes…</p>}
      {files?.length === 0 && <p className="side-note">No changes yet.</p>}
      {files?.map((file) => (
        <ChangeRow key={file.path} file={file} on={file.path === selected} onPick={() => void select(job.id, file.path, file.oldPath)} />
      ))}
    </div>
  )
}

function ChangeRow({ file, on, onPick }: { file: FileChange; on: boolean; onPick: () => void }) {
  const { name, folder } = fileName(file.path)
  return (
    <button
      className={`work-row status-${file.status}${on ? ' on' : ''}`}
      onClick={onPick}
      title={`${file.oldPath ? `${file.oldPath} → ` : ''}${file.path} · +${file.additions} −${file.deletions}`}
    >
      <FileIcon path={file.path} />
      <span className="work-row-name">
        <span className={file.status === 'deleted' ? 'deleted' : undefined}>{name}</span>
        {folder && <span className="work-row-folder">{folder}</span>}
      </span>
      <span className="file-status">{STATUS_LETTER[file.status]}</span>
    </button>
  )
}

function FileList({ job }: { job: Job }) {
  const scope = jobScope(job)
  const view = useLoom((s) => s.files[compareKey(scope)])
  const selected = useLoom((s) => s.workSelection[job.id]?.path ?? null)
  const select = useLoom((s) => s.selectWorkFile)
  const [query, setQuery] = useState('')
  const list = view?.status === 'error' ? undefined : view?.list
  const { shown, more } = filterFiles(list?.files ?? [], query)
  return (
    <div className="work-list">
      <input
        className="work-filter"
        placeholder="Filter files"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="Filter files"
      />
      {view?.status === 'error' && <p className="side-note error-text">{view.message}</p>}
      {!list && view?.status !== 'error' && <p className="side-note">Listing files…</p>}
      {shown.map((path) => {
        const { name, folder } = fileName(path)
        return (
          <button
            key={path}
            className={`work-row${path === selected ? ' on' : ''}`}
            onClick={() => void select(job.id, path, null)}
            title={path}
          >
            <FileIcon path={path} />
            <span className="work-row-name">
              <span>{name}</span>
              {folder && <span className="work-row-folder">{folder}</span>}
            </span>
          </button>
        )
      })}
      {more > 0 && <p className="side-note">{more} more; filter to find them.</p>}
      {list?.truncated && <p className="side-note">Loom lists the first files only.</p>}
    </div>
  )
}

/** A commit id is shortened like git does; a branch name stays whole. */
function shortRef(ref: string): string {
  return /^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 7) : ref
}
