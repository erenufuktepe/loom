import { useState } from 'react'
import type { FileChange, Job } from '@shared/models'
import { compareKey, STATUS_LETTER } from '../state/compare'
import { fileName } from '../state/editors'
import { needsStart } from '../state/hosts'
import { jobScope, scopeHostId, useLoom } from '../state/store'
import { filterFiles, NO_SELECTION, workKey } from '../state/workspace'
import { DiffPane } from './DiffPane'
import { FileIcon } from './FileIcon'
import { FilePane } from './FilePane'
import { StoppedBanner } from './StoppedBanner'

/** Beside a job's conversation: what it changed, and the files of the folder it works in. */
export function WorkPane({ job }: { job: Job }) {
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
