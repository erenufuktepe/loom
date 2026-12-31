import { Suspense, useEffect, useRef, type CSSProperties, type MouseEvent } from 'react'
import { isDirty } from '../state/compare'
import { pickerTitle, tabKey, type EditorTab } from '../state/editors'
import { workKey } from '../state/workspace'
import { projectColour, tabProjectId } from '../state/projectColour'
import { IS_MAC, keysText } from '../state/shortcuts'
import { isOpenFileDirty, projectById, useLoom } from '../state/store'
import { CloseIcon } from './Icons'
import { StatusDot } from './StatusDot'
import {
  BoardView,
  DraftChat,
  FilesView,
  GeneralChat,
  HistoryView,
  JobWorkspace,
  LocationPicker,
  NewJob,
  ReposView,
  WatchView,
} from './views'

/** Tabs on top and the active one below, like VS Code's editor group. */
export function EditorArea() {
  const tabs = useLoom((s) => s.tabs)
  const activeTab = useLoom((s) => s.activeTab)
  const tab = tabs.find((open) => tabKey(open) === activeTab)
  return (
    <>
      {tabs.length > 0 && (
        <div
          className="tab-strip"
          role="tablist"
          // A mouse wheel only turns up and down; the strip only scrolls sideways.
          onWheel={(event) => {
            if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY
          }}
        >
          {tabs.map((open) => (
            <Tab key={tabKey(open)} tab={open} active={tabKey(open) === activeTab} />
          ))}
          <div className="tab-strip-rest" />
        </div>
      )}
      {/* Empty while a view's code loads: only for a tab opened before the preload got to it. */}
      <Suspense fallback={<div className="empty" />}>{tab && <TabContent key={tabKey(tab)} tab={tab} />}</Suspense>
    </>
  )
}

function Tab({ tab, active }: { tab: EditorTab; active: boolean }) {
  const key = tabKey(tab)
  const activateTab = useLoom((s) => s.activateTab)
  const closeTab = useLoom((s) => s.closeTab)
  // A file with unsaved edits: a job tab's in its Work pane, or a Files tab's own.
  const dirty = useLoom((s) => {
    const fileKey = tab.kind === 'job' ? workKey(tab.jobId) : key
    return isDirty(s.compares[fileKey]) || isOpenFileDirty(s.openFiles[fileKey])
  })
  // Each project's tabs share a colour, so they're easy to pick out.
  const projectId = useLoom((s) => tabProjectId(tab, s.jobs))
  const style = projectId ? ({ '--tab-colour': projectColour(projectId) } as CSSProperties) : undefined
  const element = useRef<HTMLDivElement>(null)
  // Opened or switched to while the strip has more tabs than it can show.
  useEffect(() => {
    if (active) element.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])
  const close = (event: MouseEvent) => {
    event.stopPropagation()
    closeTab(key)
  }

  return (
    <div
      ref={element}
      className={['tab', active ? 'active' : '', dirty ? 'dirty' : '', projectId ? 'coloured' : ''].join(' ')}
      style={style}
      role="tab"
      aria-selected={active}
      onClick={() => activateTab(key)}
      // Middle click closes, as in VS Code.
      onAuxClick={(event) => event.button === 1 && close(event)}
    >
      <TabLabel tab={tab} projectId={projectId} />
      <button className="tab-close" onClick={close} aria-label="Close" title={`Close (${keysText('Mod+W', IS_MAC)})`}>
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
    case 'files':
      return (
        <span className="tab-label">
          <span className="tab-name">{repoPrefix}Files</span>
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
    case 'history':
      return (
        <span className="tab-label">
          <span className="tab-name">{{ board: 'Board', watch: 'Watch', repos: 'Repos', history: 'Chats' }[tab.kind]}</span>
        </span>
      )
    case 'location-picker':
      return (
        <span className="tab-label">
          <span className="tab-name">{pickerTitle(tab.mode)}</span>
        </span>
      )
  }
}

function TabContent({ tab }: { tab: EditorTab }) {
  const newJobProjectId = useLoom((s) => s.newJobProjectId)
  const newJobDraft = useLoom((s) => s.newJobDraft)
  switch (tab.kind) {
    case 'job':
      return <JobWorkspace jobId={tab.jobId} />
    case 'chat':
      return <DraftChat projectId={tab.projectId} />
    case 'files':
      return <FilesView projectId={tab.projectId} />
    case 'general':
      return <GeneralChat />
    case 'board':
      return <BoardView />
    case 'watch':
      return <WatchView />
    case 'repos':
      return <ReposView />
    case 'history':
      return <HistoryView />
    case 'new-job':
      return newJobProjectId ? (
        <NewJob key={`${newJobProjectId}:${newJobDraft?.jiraKey ?? ''}`} projectId={newJobProjectId} draft={newJobDraft} />
      ) : (
        <div className="empty">Add a project first.</div>
      )
    case 'location-picker':
      return <LocationPicker mode={tab.mode} />
  }
}
