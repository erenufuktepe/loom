import { useEffect, useState } from 'react'
import type { Attachment } from '@shared/attachments'
import type { DraftAttachment } from '../state/attachments'
import { FileIcon } from './FileIcon'
import { CloseIcon } from './Icons'

/** The files added to a message that isn't sent yet, each with a remove button. */
export function DraftAttachments({ files, onRemove }: { files: DraftAttachment[]; onRemove(key: string): void }) {
  return (
    <ul className="draft-attachments" aria-label="Attached files">
      {files.map((file) => (
        <li key={file.key} className="attachment-chip" title={file.name}>
          {file.preview ? <img src={file.preview} alt="" /> : <FileIcon path={file.name} />}
          <span className="attachment-name">{file.name}</span>
          <button className="icon-button" onClick={() => onRemove(file.key)} aria-label={`Remove ${file.name}`}>
            <CloseIcon size={12} />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The files sent with a message: images as pictures, the rest by name. */
export function SentAttachments({ jobId, files }: { jobId: string; files: Attachment[] }) {
  return (
    <div className="sent-attachments">
      {files.map((file) =>
        file.kind === 'image' ? (
          <SentImage key={file.id} jobId={jobId} file={file} />
        ) : (
          <FileChip key={file.id} name={file.name} />
        ),
      )}
    </div>
  )
}

function FileChip({ name }: { name: string }) {
  return (
    <span className="attachment-chip" title={name}>
      <FileIcon path={name} />
      <span className="attachment-name">{name}</span>
    </span>
  )
}

/** Read from disk while it shows, so a long conversation's images don't stay in the store. */
function SentImage({ jobId, file }: { jobId: string; file: Attachment }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let shown = true
    window.loom.jobs.image(jobId, file.id).then(
      (found) => {
        if (shown) setUrl(found)
      },
      () => undefined,
    )
    return () => {
      shown = false
    }
  }, [jobId, file.id])
  return url ? <img className="sent-image" src={url} alt={file.name} title={file.name} /> : <FileChip name={file.name} />
}
