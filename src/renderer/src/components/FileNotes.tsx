import { useLoom } from '../state/store'
import { CopyButton } from './CopyButton'
import { EmptyState } from './Page'

/** Shows only when it takes a moment, so quick reads don't flicker. */
export function Loading({ children }: { children: string }) {
  return (
    <p className="work-loading" role="status">
      {children}
    </p>
  )
}

export function FolderButton({ jobId }: { jobId: string }) {
  const openFolder = useLoom((s) => s.openFolder)
  return <button onClick={() => void openFolder(jobId)}>Open the job's folder</button>
}

/** A file the editors can't show. `size` in bytes, when it's known. */
export function Unviewable({ reason, size, jobId }: { reason: 'binary' | 'too-large'; size?: number; jobId?: string }) {
  const large = reason === 'too-large'
  return (
    <EmptyState title={large ? 'Too large to show here' : 'Not a text file'} action={jobId && <FolderButton jobId={jobId} />}>
      {large
        ? `Loom opens files up to 2 MB${size ? `; this one has ${(size / 1024 / 1024).toFixed(1)} MB` : ''}.`
        : 'It looks like an image or another binary format, so there are no lines to show.'}
    </EmptyState>
  )
}

export function ReadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const gone = message.includes('ENOENT')
  return (
    <EmptyState title={gone ? 'This file is gone' : "Couldn't open this file"} action={<button onClick={onRetry}>Try again</button>}>
      {gone ? 'It was deleted or moved after the list was read.' : message}
    </EmptyState>
  )
}

/** Above the editor when saving didn't work, with the way on. */
export function SaveProblem({ file, onReload }: { file: { text: string; conflict: boolean; saveError?: string }; onReload: () => void }) {
  if (!file.conflict && !file.saveError) return null
  return (
    <div className="save-problem" role="alert">
      <p>
        {file.conflict
          ? 'Not saved: this file changed on disk while you were editing it. Copy your version if you need it, then load the new one.'
          : `Couldn't save: ${file.saveError}`}
      </p>
      <CopyButton label="Copy your version" text={() => file.text} />
      {file.conflict && (
        <button className="small" onClick={onReload}>
          Load the new version
        </button>
      )}
    </div>
  )
}
