import { useState, type KeyboardEvent } from 'react'
import type { ChatChoices } from '@shared/models'
import type { ModelsView } from '../state/store'
import { ChatControls } from './ChatControls'

interface Props {
  /** Rejecting puts the text back and shows the error. */
  onSend(text: string): Promise<void>
  placeholder: string
  autoFocus?: boolean
  choices: ChatChoices
  models: ModelsView | undefined
  /** Rejecting shows the error; the dropdowns keep showing `choices`. */
  onChoices(patch: Partial<ChatChoices>): Promise<void> | void
}

/** The message box under a conversation, with its model, effort and mode: Enter sends, Shift+Enter adds a line. */
export function Composer({ onSend, placeholder, autoFocus = false, choices, models, onChoices }: Props) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const message = text.trim()
    if (!message) return
    setText('')
    setError(null)
    try {
      await onSend(message)
    } catch (failure) {
      setText(message)
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  const choose = async (patch: Partial<ChatChoices>) => {
    setError(null)
    try {
      await onChoices(patch)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <div className="composer-wrap">
      {error && <p className="composer-error error-text">{error}</p>}
      <div className="composer">
        <div className="composer-box">
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            rows={3}
            autoFocus={autoFocus}
          />
          <div className="composer-row">
            <ChatControls choices={choices} models={models} onChoices={(patch) => void choose(patch)} />
            <span className="spacer" />
            <button className="primary" onClick={() => void submit()} disabled={!text.trim()}>
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
