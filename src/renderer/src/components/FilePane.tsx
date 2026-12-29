import { Suspense } from 'react'
import type { CompareScope } from '@shared/models'
import { useLoom } from '../state/store'
import { Breadcrumbs } from './Breadcrumbs'
import { SaveIcon } from './Icons'
import { CodeEditor } from './views'

/** One open file in the editor. */
export function FilePane({ tabId, scope, path }: { tabId: string; scope: CompareScope; path: string }) {
  const file = useLoom((s) => s.openFiles[tabId])
  const editFile = useLoom((s) => s.editFile)
  const saveFile = useLoom((s) => s.saveFile)
  const reloadFile = useLoom((s) => s.reloadFile)
  const dirty = file?.status === 'text' && file.text !== file.saved

  return (
    <section className="editor-pane">
      <Breadcrumbs scope={scope} path={path}>
        {file?.status === 'text' && (
          <button className="icon-button" onClick={() => void saveFile(tabId)} disabled={!dirty} title="Save (Ctrl+S)">
            <SaveIcon />
          </button>
        )}
      </Breadcrumbs>
      {!file || file.status === 'loading' ? (
        <p className="editor-note">Opening {path}…</p>
      ) : file.status === 'binary' ? (
        <p className="editor-note">This is a binary file, so it isn't shown here.</p>
      ) : file.status === 'too-large' ? (
        <p className="editor-note">Too large to open here ({Math.round(file.size / 1024)} KB).</p>
      ) : file.status === 'error' ? (
        <p className="editor-note error-text">{file.message}</p>
      ) : (
        <>
          {file.saveError && (
            <div className="editor-banner" role="alert">
              <span>Couldn't save: {file.saveError}</span>
            </div>
          )}
          {file.conflict && (
            <div className="editor-banner" role="alert">
              <span>This file changed on disk after you opened it, so your edits weren't saved.</span>
              <button className="link" onClick={() => void reloadFile(tabId)}>
                Load the version on disk (drops your edits)
              </button>
            </div>
          )}
          <Suspense fallback={<p className="editor-note">Opening {path}…</p>}>
            <CodeEditor
              key={file.version}
              initialText={file.text}
              path={path}
              onChange={(text) => editFile(tabId, text)}
              onSave={() => void saveFile(tabId)}
            />
          </Suspense>
        </>
      )}
    </section>
  )
}
