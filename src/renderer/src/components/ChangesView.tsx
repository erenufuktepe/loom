import type { FileChange } from '@shared/models'
import { useLoom } from '../state/store'

const STATUS_LETTER: Record<FileChange['status'], string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' }

export function ChangesView({ jobId }: { jobId: string }) {
  const view = useLoom((s) => s.changes[jobId])
  const loadChanges = useLoom((s) => s.loadChanges)
  const files = view?.status === 'ready' ? view.files : view?.status === 'loading' ? view.files : undefined

  return (
    <div className="changes">
      <div className="changes-head">
        {files && <Totals files={files} />}
        <span className="spacer" />
        <button className="ghost small" onClick={() => void loadChanges(jobId)} disabled={view?.status === 'loading'}>
          {view?.status === 'loading' ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {view?.status === 'error' && <pre className="error-text">{view.message}</pre>}
      {!files && view?.status !== 'error' && <p className="muted">Reading the worktree…</p>}
      {files?.length === 0 && <p className="muted">No changes yet.</p>}
      {files?.map((file) => (
        <FileDiff key={file.path} file={file} />
      ))}
    </div>
  )
}

function Totals({ files }: { files: FileChange[] }) {
  const additions = files.reduce((sum, f) => sum + f.additions, 0)
  const deletions = files.reduce((sum, f) => sum + f.deletions, 0)
  return (
    <span className="muted">
      {files.length} {files.length === 1 ? 'file' : 'files'} · <span className="add">+{additions}</span>{' '}
      <span className="del">−{deletions}</span>
    </span>
  )
}

function FileDiff({ file }: { file: FileChange }) {
  return (
    <details className="file-diff" open={file.additions + file.deletions <= 400}>
      <summary>
        <span className={`file-status ${file.status}`} title={file.status}>
          {STATUS_LETTER[file.status]}
        </span>
        <span className="file-path">
          {file.oldPath && <span className="muted">{file.oldPath} → </span>}
          {file.path}
        </span>
        <span className="add">+{file.additions}</span>
        <span className="del">−{file.deletions}</span>
      </summary>
      {file.binary ? (
        <p className="muted diff-note">Binary file</p>
      ) : file.patch ? (
        <Patch patch={file.patch} />
      ) : (
        <p className="muted diff-note">{file.status === 'renamed' ? 'Moved, content unchanged' : 'No content changes'}</p>
      )}
      {file.truncated && <p className="muted diff-note">Too long to show in full.</p>}
    </details>
  )
}

function Patch({ patch }: { patch: string }) {
  return (
    <pre className="patch">
      {patch.split('\n').map((line, index) => (
        <div key={index} className={lineClass(line)}>
          {line || ' '}
        </div>
      ))}
    </pre>
  )
}

function lineClass(line: string): string {
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('\\')) return 'meta'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}
