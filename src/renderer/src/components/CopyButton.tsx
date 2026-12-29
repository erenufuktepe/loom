import { useEffect, useRef, useState } from 'react'
import { useProblem } from '../state/problem'
import { CheckIcon, CopyIcon } from './Icons'

const COPIED_MS = 1500

/** Copies `text()` and says so for a moment. Shows while its block is hovered, or with the focus. */
export function CopyButton({ label, text }: { label: string; text(button: HTMLElement): string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async (button: HTMLElement) => {
    try {
      await navigator.clipboard.writeText(text(button))
    } catch {
      useProblem.getState().show("Couldn't copy to the clipboard.")
      return
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }

  return (
    <button
      type="button"
      className={copied ? 'copy-button copied' : 'copy-button'}
      onClick={(event) => void copy(event.currentTarget)}
      aria-label={copied ? 'Copied' : label}
      title={copied ? undefined : label}
    >
      {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      {copied && <span className="copy-note">Copied</span>}
    </button>
  )
}
