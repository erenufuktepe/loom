import { Suspense, useEffect, useRef, type ReactNode } from 'react'
import type { FileChange, Job } from '@shared/models'
import { isDirty, isUnchanged, shortRef } from '../state/compare'
import { movedFrom } from '../state/changes'
import { useLoom } from '../state/store'
import { workKey } from '../state/workspace'
import type { DiffNavigation, DiffPlace } from './DiffEditor'
import { FileHead } from './FileHead'
import { Loading, ReadFailed, SaveProblem, Unviewable } from './FileNotes'
import { ArrowDownIcon, ArrowUpIcon, SplitIcon } from './Icons'
import { EmptyState } from './Page'
import { DiffEditor } from './views'

interface Props {
  job: Job
  path: string
  /** Its row in the list, while it still has one. */
  change: FileChange | undefined
  /** Buttons before the file's name and after its own. */
  lead: ReactNode
  children: ReactNode
}

/** One changed file before and after, in a job workspace's Work pane. */
export function DiffPane({ job, path, change, lead, children }: Props) {
  const key = workKey(job.id)
  const file = useLoom((s) => s.compares[key])
  const layout = useLoom((s) => s.workDiffLayout)
  const setDiffLayout = useLoom((s) => s.setWorkDiffLayout)
  const editCompare = useLoom((s) => s.editCompare)
  const saveCompare = useLoom((s) => s.saveCompare)
  const reloadCompare = useLoom((s) => s.reloadCompare)
  const navigationRef = useRef<DiffNavigation | null>(null)
  const placeRef = useRef<DiffPlace | null>(null)
  useChangeKeys(navigationRef)

  const base = job.worktree ? shortRef(job.worktree.baseRef) : 'the last commit'
  const ready = file?.status === 'ready' ? file : null
  // With one side only there is nothing to compare: the file shows as it is, or as it was.
  const whole = ready?.mtimeMs === null ? 'deleted' : ready?.added ? 'added' : null
  const unchanged = ready !== null && isUnchanged(ready)
  const from = change ? movedFrom(change) : ready?.oldPath
  const note = whole === 'added' ? 'New file' : whole === 'deleted' ? 'Deleted' : from ? `was ${from}` : null
  const loading = <Loading>Reading the diff…</Loading>

  return (
    <section className="editor-pane" aria-label={path}>
      <FileHead
        path={path}
        dirty={isDirty(file) && !ready?.conflict}
        note={note && <span className={`file-note ${whole ?? 'renamed'}`} title={note}>{note}</span>}
        lead={lead}
        onSave={() => void saveCompare(key)}
      >
        {ready && !whole && !unchanged && (
          <>
            <button
              className="icon-button"
              onClick={() => navigationRef.current?.previous()}
              title="Previous change (Shift+Alt+F5)"
              aria-label="Previous change"
            >
              <ArrowUpIcon size={15} />
            </button>
            <button
              className="icon-button"
              onClick={() => navigationRef.current?.next()}
              title="Next change (Alt+F5)"
              aria-label="Next change"
            >
              <ArrowDownIcon size={15} />
            </button>
            <button
              className="icon-button"
              onClick={() => setDiffLayout(layout === 'split' ? 'inline' : 'split')}
              title={layout === 'split' ? 'Side by side: click for one column' : 'Show side by side'}
              aria-label="Side by side"
              aria-pressed={layout === 'split'}
            >
              <SplitIcon size={15} />
            </button>
          </>
        )}
        {children}
      </FileHead>
      {!file || file.status === 'loading' ? (
        loading
      ) : file.status === 'error' ? (
        <ReadFailed message={file.message} onRetry={() => void reloadCompare(key)} />
      ) : file.status === 'unviewable' ? (
        <Unviewable reason={file.reason} jobId={job.id} />
      ) : unchanged ? (
        <EmptyState title={from ? 'Moved, nothing else changed' : 'No longer different'}>
          {from ? `This file was ${from}.` : `This file is the same as in ${base} now.`}
        </EmptyState>
      ) : whole === 'added' && file.saved === '' && file.text === '' ? (
        <EmptyState title="This new file is empty" />
      ) : (
        <>
          <SaveProblem file={file} onReload={() => void reloadCompare(key)} />
          <Suspense fallback={loading}>
            <DiffEditor
              // Remounting picks up new text from disk, or the current text when the layout changes.
              key={`${path}:${file.version}:${whole ?? layout}`}
              before={file.before}
              after={file.text}
              path={path}
              layout={whole ?? layout}
              navigationRef={navigationRef}
              placeRef={placeRef}
              onChange={(text) => editCompare(key, text)}
              onSave={() => void saveCompare(key)}
            />
          </Suspense>
        </>
      )}
    </section>
  )
}

/** Alt+F5 from outside the editor, which handles its own. */
function useChangeKeys(navigation: { current: DiffNavigation | null }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F5' || !event.altKey || event.defaultPrevented || document.querySelector('dialog[open]')) return
      event.preventDefault()
      if (event.shiftKey) navigation.current?.previous()
      else navigation.current?.next()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigation])
}
