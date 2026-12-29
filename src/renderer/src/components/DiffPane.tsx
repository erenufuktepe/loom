import { Suspense, useRef } from 'react'
import type { CompareScope } from '@shared/models'
import { isDirty } from '../state/compare'
import { useLoom } from '../state/store'
import { Breadcrumbs } from './Breadcrumbs'
import type { DiffNavigation } from './DiffEditor'
import { ArrowDownIcon, ArrowUpIcon, InlineIcon, SaveIcon, SplitIcon } from './Icons'
import { DiffEditor } from './views'

/** One changed file before and after, in a job workspace's Work pane. */
export function DiffPane({ tabId, scope, path }: { tabId: string; scope: CompareScope; path: string }) {
  const file = useLoom((s) => s.compares[tabId])
  const base = useLoom((s) => (scope.kind === 'job' ? (s.jobs[scope.id]?.worktree?.baseRef ?? 'base') : 'HEAD'))
  const layout = useLoom((s) => s.workDiffLayout)
  const setDiffLayout = useLoom((s) => s.setWorkDiffLayout)
  const editCompare = useLoom((s) => s.editCompare)
  const saveCompare = useLoom((s) => s.saveCompare)
  const reloadCompare = useLoom((s) => s.reloadCompare)
  const navigationRef = useRef<DiffNavigation | null>(null)
  const ready = file?.status === 'ready'
  const deleted = ready && file.mtimeMs === null

  return (
    <section className="editor-pane">
      <Breadcrumbs scope={scope} path={path}>
        {ready && (
          <>
            <span className="diff-sides" title={`Left: ${file.oldPath ?? path} at ${base}. Right: the file on disk.`}>
              {shortRef(base)} ↔ {deleted ? 'deleted' : 'working tree'}
            </span>
            <button className="icon-button" onClick={() => navigationRef.current?.previous()} title="Previous change (Shift+Alt+F5)">
              <ArrowUpIcon />
            </button>
            <button className="icon-button" onClick={() => navigationRef.current?.next()} title="Next change (Alt+F5)">
              <ArrowDownIcon />
            </button>
            <button
              className="icon-button"
              onClick={() => setDiffLayout(layout === 'split' ? 'inline' : 'split')}
              title={layout === 'split' ? 'Show inline' : 'Show side by side'}
            >
              {layout === 'split' ? <InlineIcon /> : <SplitIcon />}
            </button>
            {!deleted && (
              <button className="icon-button" onClick={() => void saveCompare(tabId)} disabled={!isDirty(file)} title="Save (Ctrl+S)">
                <SaveIcon />
              </button>
            )}
          </>
        )}
      </Breadcrumbs>
      {!file || file.status === 'loading' ? (
        <p className="editor-note">Opening {path}…</p>
      ) : file.status === 'error' ? (
        <p className="editor-note error-text">{file.message}</p>
      ) : file.status === 'unviewable' ? (
        <p className="editor-note">{file.reason === 'binary' ? 'Binary file' : 'Too large to compare'}: {path}</p>
      ) : (
        <>
          {file.saveError && (
            <div className="editor-banner" role="alert">
              <span>Couldn't save: {file.saveError}</span>
            </div>
          )}
          {file.conflict && (
            <div className="editor-banner" role="alert">
              <span>This file changed on disk since you opened it, so your edits weren't saved.</span>
              <button className="link" onClick={() => void reloadCompare(tabId)}>
                Load the version on disk (drops your edits)
              </button>
            </div>
          )}
          <Suspense fallback={<p className="editor-note">Opening {path}…</p>}>
            <DiffEditor
              // Remounting picks up new text from disk, or the current text when the layout changes.
              key={`${file.version}:${layout}`}
              before={file.before}
              after={file.text}
              path={path}
              editable={!deleted}
              layout={layout}
              navigationRef={navigationRef}
              onChange={(text) => editCompare(tabId, text)}
              onSave={() => void saveCompare(tabId)}
            />
          </Suspense>
        </>
      )}
    </section>
  )
}

/** A commit id is shortened like git does; a branch name stays whole. */
function shortRef(ref: string): string {
  return /^[0-9a-f]{40}$/i.test(ref) ? ref.slice(0, 7) : ref
}
