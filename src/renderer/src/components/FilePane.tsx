import { Suspense } from 'react'
import { useLoom } from '../state/store'
import { FileHead } from './FileHead'
import { Loading, ReadFailed, SaveProblem, Unviewable } from './FileNotes'
import { CodeEditor } from './views'

interface Props {
  /** Where the file is kept in `openFiles`. */
  fileKey: string
  path: string
  /** The job whose folder it's in, if it's a job's. */
  jobId?: string
}

/** One open file in the editor. */
export function FilePane({ fileKey: key, path, jobId }: Props) {
  const file = useLoom((s) => s.openFiles[key])
  const editFile = useLoom((s) => s.editFile)
  const saveFile = useLoom((s) => s.saveFile)
  const reloadFile = useLoom((s) => s.reloadFile)
  const dirty = file?.status === 'text' && file.text !== file.saved
  const loading = <Loading>Opening the file…</Loading>

  return (
    <section className="editor-pane" aria-label={path}>
      <FileHead path={path} dirty={dirty && !file.conflict} onSave={() => void saveFile(key)} />
      {!file || file.status === 'loading' ? (
        loading
      ) : file.status === 'binary' ? (
        <Unviewable reason="binary" jobId={jobId} />
      ) : file.status === 'too-large' ? (
        <Unviewable reason="too-large" size={file.size} jobId={jobId} />
      ) : file.status === 'error' ? (
        <ReadFailed message={file.message} onRetry={() => void reloadFile(key)} />
      ) : (
        <>
          <SaveProblem file={file} onReload={() => void reloadFile(key)} />
          <Suspense fallback={loading}>
            <CodeEditor
              key={`${path}:${file.version}`}
              initialText={file.text}
              path={path}
              onChange={(text) => editFile(key, text)}
              onSave={() => void saveFile(key)}
            />
          </Suspense>
        </>
      )}
    </section>
  )
}
