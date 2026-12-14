import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { CompareScope, FileChange } from '@shared/models'
import { compareKey, STATUS_LETTER } from '../state/compare'
import { fileName, tabKey } from '../state/editors'
import { needsStart } from '../state/hosts'
import { scopeHostId, useLoom, workScope } from '../state/store'
import { BranchIcon, ChevronIcon } from './Icons'
import { FileIcon } from './FileIcon'
import { StoppedBanner } from './StoppedBanner'

/** Changed files of the chosen job or project, like VS Code's Source Control view. A click opens the file's diff. */
export function SourceControlView() {
  const scope = useLoom(useShallow(workScope))
  if (!scope) return <p className="side-note">Open a job or a project to see what changed.</p>
  return <Changes key={compareKey(scope)} scope={scope} />
}

function Changes({ scope }: { scope: CompareScope }) {
  const [open, setOpen] = useState(true)
  const view = useLoom((s) => s.changes[compareKey(scope)])
  const where = useLoom(
    useShallow((s) => {
      if (scope.kind === 'project') return { name: s.projects.find((p) => p.id === scope.id)?.name ?? '', branch: null, base: 'HEAD' }
      const job = s.jobs[scope.id]
      return { name: job?.title ?? '', branch: job?.worktree?.branch ?? null, base: job?.worktree?.baseRef ?? '' }
    }),
  )
  const hostId = useLoom((s) => scopeHostId(s, scope))
  // On a stopped workspace the banner says why changes can't be read.
  const stopped = useLoom((s) => needsStart(s.hostStates, hostId))
  const loadChanges = useLoom((s) => s.loadChanges)
  const files = view?.status === 'error' ? undefined : view?.files

  return (
    <>
      <StoppedBanner hostId={hostId} onStarted={() => void loadChanges(scope)} />
      <div className="side-scroll">
        <div className="scm-where" title={scope.kind === 'job' ? `Compared with ${where.base}` : 'Compared with the last commit'}>
          {where.branch ? (
            <>
              <BranchIcon size={14} />
              <span className="scm-branch">{where.branch}</span>
            </>
          ) : (
            <span className="scm-branch">{where.name}</span>
          )}
          <span className="muted">{scope.kind === 'job' ? 'vs. where the branch started' : 'vs. last commit'}</span>
        </div>
        <section className="pane-section">
          <div className="pane-head">
            <button className="pane-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
              <ChevronIcon open={open} />
              <span className="pane-title">Changes</span>
            </button>
            {files && <span className="count">{files.length}</span>}
          </div>
          {open && (
            <>
              {view?.status === 'error' && !stopped && <p className="side-note error-text">{view.message}</p>}
              {!files && view?.status !== 'error' && !stopped && <p className="side-note">Reading changes…</p>}
              {files?.length === 0 && <p className="side-note">No changes.</p>}
              <ul className="change-list">
                {files?.map((file) => (
                  <li key={file.path}>
                    <ChangeRow scope={scope} file={file} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </>
  )
}

function ChangeRow({ scope, file }: { scope: CompareScope; file: FileChange }) {
  const openCompare = useLoom((s) => s.openCompare)
  const on = useLoom((s) => s.activeTab === tabKey({ kind: 'diff', scope, path: file.path, oldPath: null, preview: false }))
  const { name, folder } = fileName(file.path)
  const change = { path: file.path, oldPath: file.oldPath }
  const title = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
  return (
    <button
      className={`change-row status-${file.status}${on ? ' on' : ''}`}
      onClick={() => void openCompare(scope, change)}
      onDoubleClick={() => void openCompare(scope, change, true)}
      title={`${title} · +${file.additions} −${file.deletions}`}
    >
      <FileIcon path={file.path} />
      <span className={file.status === 'deleted' ? 'change-name deleted' : 'change-name'}>{name}</span>
      <span className="change-folder">{folder}</span>
      <span className="change-stat">
        <span className="add">+{file.additions}</span> <span className="del">−{file.deletions}</span>
      </span>
      <span className="file-status">{STATUS_LETTER[file.status]}</span>
    </button>
  )
}
