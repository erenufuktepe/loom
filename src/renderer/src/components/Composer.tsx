import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import type { AttachmentInput } from '@shared/attachments'
import type { ChatChoices } from '@shared/models'
import { pastesFiles, readAttachments } from '../state/attachments'
import { composerKey } from '../state/composerKey'
import { errorText } from '../state/hosts'
import { prepareImage } from '../state/prepareImage'
import { EMPTY_DRAFT, sendDraft, useDrafts } from '../state/drafts'
import { mayTakeFocus } from '../state/focus'
import { useLoom, type ModelsView } from '../state/store'
import { DraftAttachments } from './Attachments'
import { ChatControls } from './ChatControls'
import { PlusIcon } from './Icons'

interface Props {
  /** Rejecting puts the text and files back and shows the error. The text may be empty when there are files. */
  onSend(text: string, attachments: AttachmentInput[]): Promise<void>
  placeholder: string
  /** Claude's suggested next message: shown while the box is empty, and Tab fills it in. */
  suggestion?: string
  autoFocus?: boolean
  /** The box takes the focus when it shows and whenever this changes, unless you're using something that keeps it. */
  focusKey?: number
  choices: ChatChoices
  models: ModelsView | undefined
  /** Up in the empty box, while an approval waits above it. */
  onAnswer?(): void
  /** Rejecting shows the error; the dropdowns keep showing `choices`. */
  onChoices(patch: Partial<ChatChoices>): Promise<void> | void
}

/**
 * The message box under a conversation, with its model, effort and mode: Enter sends, Shift+Enter adds a line. Files
 * are added by pasting, dropping them on the box, or with +. What's typed is kept per tab (`state/drafts.ts`).
 */
export function Composer({
  onSend,
  placeholder,
  suggestion,
  autoFocus = false,
  focusKey,
  onAnswer,
  choices,
  models,
  onChoices,
}: Props) {
  // A message box only shows in the active tab, and each tab mounts its own.
  const [draftKey] = useState(() => useLoom.getState().activeTab ?? '')
  const { text, files, error, busy } = useDrafts((s) => s.drafts[draftKey] ?? EMPTY_DRAFT)
  const update = useDrafts((s) => s.update)
  const setText = (next: string) => update(draftKey, () => ({ text: next }))
  const setError = (next: string | null) => update(draftKey, () => ({ error: next }))
  const [dropping, setDropping] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (focusKey !== undefined && mayTakeFocus(document.activeElement)) box.current?.focus()
  }, [focusKey])

  const addFiles = async (picked: File[]) => {
    if (picked.length === 0 || busy) return
    update(draftKey, () => ({ busy: true, error: null }))
    try {
      const { added, problems } = await readAttachments(picked, files.length, prepareImage)
      update(draftKey, (draft) => ({ files: [...draft.files, ...added], error: problems.length > 0 ? problems.join(' ') : null }))
    } finally {
      update(draftKey, () => ({ busy: false }))
    }
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const { types, files: pasted } = event.clipboardData
    if (!pastesFiles({ types, fileCount: pasted.length })) return
    event.preventDefault()
    void addFiles([...pasted])
  }

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setDropping(true)
  }

  const onDrop = (event: DragEvent) => {
    setDropping(false)
    if (event.dataTransfer.files.length === 0) return
    event.preventDefault()
    void addFiles([...event.dataTransfer.files])
  }

  const submit = () => sendDraft(draftKey, onSend)

  const choose = async (patch: Partial<ChatChoices>) => {
    setError(null)
    try {
      await onChoices(patch)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  const suggesting = !text && !!suggestion

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const action = composerKey(
      { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing },
      suggesting,
      !text && !!onAnswer,
    )
    if (action) event.preventDefault()
    if (action === 'accept') setText(suggestion ?? '')
    else if (action === 'send') void submit()
    else if (action === 'answer') onAnswer?.()
  }

  return (
    <div className="composer-wrap">
      {error && (
        <p className="composer-error error-text" role="alert">
          {error}
        </p>
      )}
      <div className="composer">
        <div
          className={dropping ? 'composer-box dropping' : 'composer-box'}
          onDragOver={onDragOver}
          onDragLeave={() => setDropping(false)}
          onDrop={onDrop}
        >
          {files.length > 0 && (
            <DraftAttachments
              files={files}
              onRemove={(key) => update(draftKey, (draft) => ({ files: draft.files.filter((file) => file.key !== key) }))}
            />
          )}
          <textarea
            ref={box}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={suggesting ? suggestion : placeholder}
            aria-label="Message"
            rows={1}
            autoFocus={autoFocus}
          />
          {suggesting && <kbd className="composer-hint">Tab</kbd>}
          <div className="composer-row">
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void addFiles([...(event.target.files ?? [])])
                // So picking the same file again counts as a change.
                event.target.value = ''
              }}
            />
            <button
              className="icon-button"
              onClick={() => picker.current?.click()}
              disabled={busy}
              title="Attach images or files (or paste, or drop them here)"
              aria-label="Attach files"
            >
              <PlusIcon />
            </button>
            <ChatControls choices={choices} models={models} onChoices={(patch) => void choose(patch)} />
            <span className="spacer" />
            <button className="primary" onClick={() => void submit()} disabled={busy || (!text.trim() && files.length === 0)}>
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
