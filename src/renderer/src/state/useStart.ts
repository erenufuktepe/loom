import { useState } from 'react'
import { useDrafts } from './drafts'
import { withStart } from './starts'

/** Fills the tab's message box from a starting point, then gives it the focus. */
export function useStart(draftKey: string) {
  const [last, setLast] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState(0)
  const fill = (start: string) => {
    useDrafts.getState().update(draftKey, (draft) => ({ text: withStart(draft.text, start, last) }))
    setLast(start)
    setFocusKey((key) => key + 1)
  }
  return { fill, focusKey }
}
