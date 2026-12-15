import type { CSSProperties, MouseEvent } from 'react'
import { isDirty } from '../state/compare'
import { fileName, pickerTitle, tabKey, type EditorTab } from '../state/editors'
import { projectColour, tabProjectId } from '../state/projectColour'
import { projectById, useLoom } from '../state/store'
import { DiffPane } from './DiffPane'
import { FilePane } from './FilePane'
import { FileIcon } from './FileIcon'
import { CloseIcon } from './Icons'
import { JobView } from './JobView'
import { LocationPicker } from './LocationPicker'
import { NewJob } from './NewJob'
import { StatusDot } from './StatusDot'
import { DraftChat } from './DraftChat'
import { GeneralChat } from './GeneralChat'
import { JobWorkspace } from './JobWorkspace'
import { BoardView } from './BoardView'
import { WatchView } from './WatchView'
import { ReposView } from './ReposView'

/** Tabs on top and the active one below, like VS Code's editor group. */
export function EditorArea() {
  const tabs = useLoom((s) => s.tabs)
  const activeTab = useLoom((s) => s.activeTab)
  const tab = tabs.find((open) => tabKey(open) === activeTab)
  return (
    <>
      {tabs.length > 0 && (
        <div className="tab-strip" role="tablist">
          {tabs.map((open) => (
            <Tab key={tabKey(open)} tab={open} active={tabKey(open) === activeTab} />
          ))}
          <div className="tab-strip-rest" />
        </div>
      )}
      {tab ? <TabContent key={tabKey(tab)} tab={tab} /> : <Welcome />}
    </>
  )
}

function Tab({ tab, active }: { tab: EditorTab; active: boolean }) {
  const key = tabKey(tab)
  const activateTab = useLoom((s) => s.activateTab)
  const closeTab = useLoom((s) => s.closeTab)
  const pinTab = useLoom((s) => s.pinTab)
  const dirty = useLoom((s) => {
    const file = s.openFiles[key]
    return isDirty(s.compares[key]) || (file?.status === 'text' && file.text !== file.saved)
  })
  const preview = (tab.kind === 'file' || tab.kind === 'diff') && tab.preview
  // Each project's tabs share a colour, so they're easy to pick out.
  const projectId = useLoom((s) => tabProjectId(tab, s.jobs))
  const style = projectId ? ({ '--tab-colour': projectColour(projectId) } as CSSProperties) : undefined
  const close = (event: MouseEvent) => {
    event.stopPropagation()
    closeTab(key)
  }

  return (
    <div
      className={['tab', active ? 'active' : '', preview ? 'preview' : '', dirty ? 'dirty' : '', projectId ? 'coloured' : ''].join(' ')}
      style={style}
      role="tab"
      aria-selected={active}
      onClick={() => activateTab(key)}
      onDoubleClick={() => pinTab(key)}
      // Middle click closes, as in VS Code.
      onAuxClick={(event) => event.button === 1 && close(event)}
      title={tabTitle(tab)}
    >
      <TabLabel tab={tab} projectId={projectId} />
      <button className="tab-close" onClick={close} aria-label="Close" title="Close (Ctrl+W)">
        <span className="tab-dirty" aria-hidden>
          ●
        </span>
        <CloseIcon size={14} />
      </button>
    </div>
  )
}

function TabLabel({ tab, projectId }: { tab: EditorTab; projectId: string | null }) {
  const job = useLoom((s) => (tab.kind === 'job' ? s.jobs[tab.jobId] : undefined))
  const repo = useLoom((s) => projectById(s, projectId)?.name)
  // Conversations lead with their repo, so tabs of different repos with similar titles tell apart.
  const repoPrefix = repo && <span className="tab-repo">{repo}</span>
  switch (tab.kind) {
    case 'job':
      return (
        <span className="tab-label">
          {job && <StatusDot status={job.status} />}
          <span className="tab-name">
            {repoPrefix}
            {job?.title ?? 'Job'}
          </span>
        </span>
      )
    case 'new-job':
    case 'chat':
    case 'general':
      return (
        <span className="tab-label">
          <span className="tab-name">
            {tab.kind === 'chat' && repoPrefix}
            {tab.kind === 'new-job' ? 'New job' : 'New chat'}
          </span>
        </span>
      )
    case 'board':
    case 'watch':
    case 'repos':
      return (
        <span className="tab-label">
          <span className="tab-name">{{ board: 'Board', watch: 'Watch', repos: 'Repos' }[tab.kind]}</span>
        </span>
      )
    case 'location-picker':
      return (
        <span className="tab-label">
          <span className="tab-name">{pickerTitle(tab.mode)}</span>
        </span>
      )
    case 'file':
    case 'diff': {
      const { name } = fileName(tab.path)
      return (
        <span className="tab-label">
          <FileIcon path={tab.path} />
          <span className="tab-name">
            {name}
            {tab.kind === 'diff' && <span className="tab-suffix"> (Working Tree)</span>}
          </span>
        </span>
      )
    }
  }
}

function tabTitle(tab: EditorTab): string {
  if (tab.kind === 'file') return tab.path
  if (tab.kind === 'diff') return `${tab.oldPath ? `${tab.oldPath} → ` : ''}${tab.path} (changes)`
  return ''
}

function TabContent({ tab }: { tab: EditorTab }) {
  const layout = useLoom((s) => s.layout)
  const newJobProjectId = useLoom((s) => s.newJobProjectId)
  const newJobDraft = useLoom((s) => s.newJobDraft)
  switch (tab.kind) {
    case 'job':
      return layout === 'home' ? <JobWorkspace jobId={tab.jobId} /> : <JobView jobId={tab.jobId} />
    case 'chat':
      return <DraftChat projectId={tab.projectId} />
    case 'general':
      return <GeneralChat />
    case 'board':
      return <BoardView />
    case 'watch':
      return <WatchView />
    case 'repos':
      return <ReposView />
    case 'new-job':
      return newJobProjectId ? (
        <NewJob key={`${newJobProjectId}:${newJobDraft?.jiraKey ?? ''}`} projectId={newJobProjectId} draft={newJobDraft} />
      ) : (
        <div className="empty">Add a project first.</div>
      )
    case 'location-picker':
      return <LocationPicker mode={tab.mode} />
    case 'file':
      return <FilePane tabId={tabKey(tab)} scope={tab.scope} path={tab.path} />
    case 'diff':
      return <DiffPane tabId={tabKey(tab)} scope={tab.scope} path={tab.path} />
  }
}

function Welcome() {
  const hasProjects = useLoom((s) => s.projects.length > 0)
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  const newChat = useLoom((s) => s.newChat)
  return (
    <div className="welcome">
      <h1>Loom</h1>
      <div className="welcome-actions">
        {hasProjects ? (
          <button className="link" onClick={() => newChat(null)}>
            New chat…
          </button>
        ) : null}
        <button className="link" onClick={() => showLocationPicker('project')}>
          Add project folder…
        </button>
      </div>
      <dl className="welcome-keys">
        <dt>Jobs</dt>
        <dd>
          <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>J</kbd>
        </dd>
        <dt>Explorer</dt>
        <dd>
          <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>E</kbd>
        </dd>
        <dt>Source Control</dt>
        <dd>
          <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>G</kbd>
        </dd>
        <dt>Toggle side bar</dt>
        <dd>
          <kbd>Ctrl</kbd> <kbd>B</kbd>
        </dd>
        <dt>Jira and pull requests</dt>
        <dd>
          <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>B</kbd>
        </dd>
      </dl>
    </div>
  )
}
