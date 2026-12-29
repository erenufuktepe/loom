import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { FileChange, Job } from '@shared/models'
import { changeTotals, fileAt, nextToView } from '../state/changes'
import { compareKey, shortRef } from '../state/compare'
import { hostLabel, needsStart } from '../state/hosts'
import { readShare } from '../state/split'
import { readStored, writeStored } from '../state/storage'
import { jobScope, scopeHostId, useLoom } from '../state/store'
import { isViewed, NO_MARKS, useViewed } from '../state/viewed'
import { NO_SELECTION, type WorkSelection } from '../state/workspace'
import { ChangeList } from './ChangeList'
import { DiffPane } from './DiffPane'
import { FileList } from './FileList'
import { Loading } from './FileNotes'
import { FilePane } from './FilePane'
import { CheckIcon, ChevronIcon, ChevronLeftIcon, ChevronRightIcon, RefreshIcon } from './Icons'
import { EmptyState } from './Page'
import { PaneSplitter } from './PaneSplitter'

const FOLDED_KEY = 'loom.workListFolded'
const SHARE_KEY = 'loom.workShare'
const WORKING: Job['status'][] = ['running', 'queued', 'needs-approval']
const NO_FILES: FileChange[] = []

/** Beside a job's conversation: what it changed, and the files of the folder it works in. */
export function WorkPane({ job }: { job: Job }) {
  const { pane, path } = useLoom((s) => s.workSelection[job.id] ?? NO_SELECTION)
  const scope = jobScope(job)
  const key = compareKey(scope)
  const changes = useLoom((s) => s.changes[key])
  const files = useLoom((s) => s.files[key])
  const showWorkPane = useLoom((s) => s.showWorkPane)
  const loadChanges = useLoom((s) => s.loadChanges)
  const loadFiles = useLoom((s) => s.loadFiles)
  const [share, setShare] = useWorkShare()
  const [folded, setFolded] = useState(() => readStored(FOLDED_KEY) === 'yes')
  /** Clicking Files is asking for one: its filter takes the focus once the list is there. */
  const wantsFilterRef = useRef(false)
  const changed = changes?.status === 'error' ? undefined : changes?.files
  const refreshing = (pane === 'changes' ? changes : files)?.status === 'loading'
  const refresh = () => void (pane === 'changes' ? loadChanges(scope) : loadFiles(scope))
  // Without an open file there is nothing to make room for.
  const listShown = !folded || path === null

  const fold = () => {
    writeStored(FOLDED_KEY, folded ? 'no' : 'yes')
    setFolded(!folded)
  }
  const show = (next: WorkSelection['pane']) => {
    wantsFilterRef.current = next === 'files'
    showWorkPane(job.id, next)
  }
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const other = event.currentTarget.parentElement?.querySelector<HTMLElement>('[aria-selected=false]')
    other?.focus()
    showWorkPane(job.id, pane === 'changes' ? 'files' : 'changes')
  }
  const tab = (name: WorkSelection['pane'], label: ReactNode) => (
    <button
      role="tab"
      aria-selected={pane === name}
      tabIndex={pane === name ? 0 : -1}
      onClick={() => show(name)}
      onKeyDown={onTabKey}
    >
      {label}
    </button>
  )

  return (
    <section className="work-pane" aria-label="Work" style={{ '--share': `${share}%` } as CSSProperties}>
      <PaneSplitter share={share} onChange={setShare} />
      <div className="work-head">
        <div className="work-tabs" role="tablist" aria-label="Work">
          {tab('changes', <>Changes{changed && changed.length > 0 && <span className="work-count">{changed.length}</span>}</>)}
          {tab('files', 'Files')}
        </div>
        {pane === 'changes' && changed && changed.length > 0 && <ReviewState files={changed} scopeKey={key} />}
        {path !== null && (
          <button
            className="icon-button"
            onClick={fold}
            title={folded ? 'Show the list' : 'Hide the list'}
            aria-label="File list"
            aria-expanded={!folded}
          >
            <ChevronIcon open={!folded} />
          </button>
        )}
        <button
          className="icon-button"
          onClick={refresh}
          title="Read the list again"
          aria-label="Read the list again"
          aria-busy={refreshing}
        >
          <RefreshIcon size={14} />
        </button>
      </div>
      {pane === 'changes' ? (
        <Changes job={job} path={path} listShown={listShown} onRetry={refresh} onBrowse={() => show('files')} />
      ) : files && files.status !== 'error' && files.list ? (
        <div className="work-body">
          {listShown && <OpenableFiles job={job} listing={files.list} changes={changed} path={path} wantsFilterRef={wantsFilterRef} />}
          {path !== null && (
            <div className="work-view">
              <FilePane jobId={job.id} path={path} />
            </div>
          )}
        </div>
      ) : (
        <NoList job={job} what="files" error={files?.status === 'error' ? files.message : null} onRetry={refresh} />
      )}
    </section>
  )
}

/** The Work pane's width in percent, kept for every job. */
function useWorkShare(): [number, (share: number) => void] {
  const [share, setShare] = useState(() => readShare(readStored(SHARE_KEY)))
  const change = (next: number) => {
    writeStored(SHARE_KEY, String(next))
    setShare(next)
  }
  return [share, change]
}

/** How big the change is, and how much of it you've looked at. */
function ReviewState({ files, scopeKey }: { files: FileChange[]; scopeKey: string }) {
  const marks = useViewed((s) => s.folders[scopeKey] ?? NO_MARKS)
  const { additions, deletions } = changeTotals(files)
  const viewed = files.filter((file) => isViewed(marks, file)).length
  return (
    <>
      {viewed > 0 && (
        <span className="work-viewed" role="status">
          {viewed === files.length ? (
            <>
              <CheckIcon size={13} /> All viewed
            </>
          ) : (
            `${viewed} of ${files.length} viewed`
          )}
        </span>
      )}
      <span className="work-counts total" title={`${additions} lines added, ${deletions} removed`}>
        <span className="added">+{additions}</span> <span className="removed">−{deletions}</span>
      </span>
    </>
  )
}

interface ChangesProps {
  job: Job
  path: string | null
  listShown: boolean
  onRetry: () => void
  onBrowse: () => void
}

function Changes({ job, path, listShown, onRetry, onBrowse }: ChangesProps) {
  const key = compareKey(jobScope(job))
  const view = useLoom((s) => s.changes[key])
  const select = useLoom((s) => s.selectWorkFile)
  const marks = useViewed((s) => s.folders[key] ?? NO_MARKS)
  const mark = useViewed((s) => s.mark)
  const jobId = job.id
  const files = (view?.status === 'error' ? undefined : view?.files) ?? NO_FILES
  const pick = useCallback((file: FileChange) => void select(jobId, file.path, file.oldPath), [select, jobId])
  const step = useCallback((by: 1 | -1) => stepChange(jobId, by), [jobId])
  const tick = useCallback((file: FileChange, on: boolean) => mark(key, files, file, on), [mark, key, files])
  useReviewKeys(jobId)

  if (!view || view.status === 'error' || !view.files) {
    const error = view?.status === 'error' ? view.message : null
    return <NoList job={job} what="changes" error={error} onRetry={onRetry} onBrowse={onBrowse} />
  }
  if (files.length === 0 && path === null) return <NoChanges job={job} onBrowse={onBrowse} />
  const current = files.find((file) => file.path === path)
  const viewed = current !== undefined && isViewed(marks, current)
  return (
    <div className="work-body">
      {listShown && files.length > 0 && (
        <ChangeList files={files} selected={path} marks={marks} onPick={pick} onMark={tick} onStep={step} />
      )}
      {path !== null && (
        <div className="work-view">
          <DiffPane
            job={job}
            path={path}
            change={current}
            lead={
              <span className="file-steps">
                <button
                  className="icon-button"
                  onClick={() => step(-1)}
                  disabled={!current || !fileAt(files, path, -1)}
                  title="Previous file (Shift+Alt+F6)"
                  aria-label="Previous file"
                >
                  <ChevronLeftIcon />
                </button>
                <button
                  className="icon-button"
                  onClick={() => step(1)}
                  disabled={!fileAt(files, path, 1)}
                  title="Next file (Alt+F6)"
                  aria-label="Next file"
                >
                  <ChevronRightIcon />
                </button>
              </span>
            }
          >
            {current && (
              <button
                className="ghost small view-button"
                onClick={() => toggleViewed(jobId)}
                aria-label="Viewed"
                aria-pressed={viewed}
                title={viewed ? 'Clear the tick (Alt+F7)' : 'Tick it and open the next one (Alt+F7)'}
              >
                <span className="tick-box">{viewed && <CheckIcon size={12} />}</span>
                <span className="view-label">Viewed</span>
              </button>
            )}
          </DiffPane>
        </div>
      )}
    </div>
  )
}

/** The changes of the folder a job works in, while its Changes list is what shows. */
function shownChanges(jobId: string): { key: string; files: FileChange[]; path: string | null } | null {
  const state = useLoom.getState()
  const job = state.jobs[jobId]
  const { pane, path } = state.workSelection[jobId] ?? NO_SELECTION
  if (!job || pane !== 'changes') return null
  const key = compareKey(jobScope(job))
  const view = state.changes[key]
  return view && view.status !== 'error' && view.files ? { key, files: view.files, path } : null
}

function stepChange(jobId: string, step: 1 | -1): void {
  const shown = shownChanges(jobId)
  const next = shown && fileAt(shown.files, shown.path, step)
  if (next) void useLoom.getState().selectWorkFile(jobId, next.path, next.oldPath)
}

/** Ticks the open file and goes on to the next one without a tick; on a ticked file it only clears the tick. */
function toggleViewed(jobId: string): void {
  const shown = shownChanges(jobId)
  const file = shown?.files.find((candidate) => candidate.path === shown.path)
  if (!shown || !file) return
  const { folders, mark } = useViewed.getState()
  const on = !isViewed(folders[shown.key] ?? NO_MARKS, file)
  mark(shown.key, shown.files, file, on)
  const marks = useViewed.getState().folders[shown.key] ?? NO_MARKS
  const next = on && nextToView(shown.files, file.path, (candidate) => isViewed(marks, candidate))
  if (next) void useLoom.getState().selectWorkFile(jobId, next.path, next.oldPath)
}

/** Alt+F6 and Alt+F7 work wherever the focus is, so a review goes on from the message box too. */
function useReviewKeys(jobId: string) {
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open]')) return
      if (event.key === 'F6') stepChange(jobId, event.shiftKey ? -1 : 1)
      else if (event.key === 'F7' && !event.shiftKey && !event.repeat) toggleViewed(jobId)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [jobId])
}

interface OpenableFilesProps {
  job: Job
  listing: Parameters<typeof FileList>[0]['listing']
  changes: FileChange[] | undefined
  path: string | null
  wantsFilterRef: RefObject<boolean>
}

function OpenableFiles({ job, listing, changes, path, wantsFilterRef }: OpenableFilesProps) {
  const select = useLoom((s) => s.selectWorkFile)
  const open = (file: string) => void select(job.id, file, null)
  return <FileList listing={listing} changes={changes} selected={path} wantsFocusRef={wantsFilterRef} onOpen={open} />
}

function NoChanges({ job, onBrowse }: { job: Job; onBrowse: () => void }) {
  const browse = <button onClick={onBrowse}>Browse the files</button>
  if (WORKING.includes(job.status)) {
    return (
      <EmptyState title="No changes yet" action={browse}>
        What Claude edits shows here when it finishes its turn.
      </EmptyState>
    )
  }
  return (
    <EmptyState title="No changes" action={browse}>
      {job.worktree
        ? `This branch is the same as ${shortRef(job.worktree.baseRef)}, where it started.`
        : 'Everything in this folder is committed.'}
    </EmptyState>
  )
}

interface NoListProps {
  job: Job
  what: WorkSelection['pane']
  error: string | null
  onRetry: () => void
  onBrowse?: () => void
}

/** In place of a list that isn't here: still being read, out of reach, or failed. */
function NoList({ job, what, error, onRetry, onBrowse }: NoListProps) {
  const hostId = useLoom((s) => scopeHostId(s, jobScope(job)))
  const stopped = useLoom((s) => needsStart(s.hostStates, hostId))
  const starting = useLoom((s) => (hostId ? s.hostStates[hostId]?.connection === 'starting' : false))
  const host = useLoom((s) => hostLabel(s.hosts, hostId))
  if (stopped) {
    return (
      <EmptyState title={starting ? `${host} is starting` : `${host} is stopped`}>
        The {what} show here once it runs.
      </EmptyState>
    )
  }
  if (error === null) return <Loading>{what === 'changes' ? 'Reading the changes…' : 'Listing the files…'}</Loading>
  if (error.includes('not in a git repository')) {
    return (
      <EmptyState title="No git repository here" action={<button onClick={onBrowse}>Browse the files</button>}>
        Changes are found with git. Run git init in this folder to see them here.
      </EmptyState>
    )
  }
  return (
    <EmptyState title={`Couldn't read the ${what}`} action={<button onClick={onRetry}>Try again</button>}>
      {error}
    </EmptyState>
  )
}
