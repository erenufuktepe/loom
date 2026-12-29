import { useEffect, useRef, type RefObject } from 'react'
import { messageSeq, useFind } from '../state/find'
import { useLoom } from '../state/store'
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from './Icons'
import { TranscriptFinder } from './transcriptFinder'

/** Find in conversation, over the top of it: Enter and Shift+Enter move between matches, Escape closes. */
export function FindBar({
  jobId,
  scroller,
  onReveal,
}: {
  jobId: string
  scroller: RefObject<HTMLDivElement | null>
  /** The view shows a match now. */
  onReveal(): void
}) {
  const query = useFind((s) => s.query)
  const message = useFind((s) => s.message)
  const current = useFind((s) => s.current)
  const total = useFind((s) => s.total)
  const focusDue = useFind((s) => s.focusDue)
  const setQuery = useFind((s) => s.setQuery)
  const input = useRef<HTMLInputElement>(null)
  const finder = useRef<TranscriptFinder | null>(null)

  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const made = new TranscriptFinder({
      scroller: element,
      onResult: useFind.getState().setResult,
      onReveal,
      target: (wanted) => {
        const seq = messageSeq(useLoom.getState().transcripts[jobId] ?? [], wanted)
        return seq === null ? null : element.querySelector(`[data-seq="${seq}"]`)
      },
    })
    finder.current = made
    return () => {
      finder.current = null
      made.destroy()
    }
  }, [jobId, scroller, onReveal])

  useEffect(() => finder.current?.search(query, message), [jobId, query, message])

  useEffect(() => {
    if (!focusDue) return
    input.current?.focus()
    input.current?.select()
    useFind.getState().focused()
  }, [focusDue])

  const close = () => {
    const { opener } = useFind.getState()
    const back = opener?.isConnected && opener !== document.body && !opener.closest('.find-bar') ? opener : null
    const box = input.current?.closest('.job-view')?.querySelector<HTMLElement>('.composer textarea')
    if (back instanceof HTMLElement) back.focus()
    else box?.focus()
    useFind.getState().close()
  }

  return (
    <div className="find-place">
      <div
        className="find-bar"
        role="search"
        aria-label="Find in conversation"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
          } else if (event.key === 'Enter' && event.target === input.current) {
            event.preventDefault()
            finder.current?.step(event.shiftKey ? -1 : 1)
          }
        }}
      >
        <input
          ref={input}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find in conversation"
          aria-label="Find in conversation"
          spellCheck={false}
        />
        <span className={`find-count${total === 0 ? ' none' : ''}`} role="status">
          {query.trim() && (total === 0 ? 'No results' : current === 0 ? `${total} found` : `${current} of ${total}`)}
        </span>
        <button
          className="icon-button"
          onClick={() => finder.current?.step(-1)}
          disabled={total === 0}
          aria-label="Previous match"
          title="Previous match (Shift+Enter)"
        >
          <ArrowUpIcon size={14} />
        </button>
        <button
          className="icon-button"
          onClick={() => finder.current?.step(1)}
          disabled={total === 0}
          aria-label="Next match"
          title="Next match (Enter)"
        >
          <ArrowDownIcon size={14} />
        </button>
        <button className="icon-button" onClick={close} aria-label="Close" title="Close (Escape)">
          <CloseIcon size={14} />
        </button>
      </div>
    </div>
  )
}
