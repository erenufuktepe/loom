import { create } from 'zustand'
import type { TranscriptEntry } from '@shared/models'

interface FindState {
  /** The job whose conversation is searched; null when the find bar is closed. */
  jobId: string | null
  query: string
  /** The message to start at, as `ChatMatch.message`, for a chat opened from the Chats page's results. */
  message: number | null
  /** Which match is current, from 1; 0 for none. */
  current: number
  total: number
  /** The bar should take the focus: just opened, or asked for again. */
  focusDue: boolean
  /** Where the focus was, to go back to. */
  opener: Element | null
  /** Shows the bar, with the last search when it's open for that job and no `query` is given. */
  open(jobId: string, query?: string, message?: number | null): void
  setQuery(query: string): void
  setResult(result: { current: number; total: number }): void
  focused(): void
  close(): void
  /** The app shows `jobId` now (null: no job): a bar left open on another one closes. */
  leave(jobId: string | null): void
}

/** Find in conversation. Its own store, so typing and new matches render the find bar and nothing else. */
export const useFind = create<FindState>()((set, get) => ({
  jobId: null,
  query: '',
  message: null,
  current: 0,
  total: 0,
  focusDue: false,
  opener: null,

  open(jobId, query, message = null) {
    const { jobId: before, query: last, message: at, opener } = get()
    const active = globalThis.document?.activeElement ?? null
    set({
      jobId,
      query: query ?? (before === jobId ? last : ''),
      message: query === undefined && before === jobId ? at : message,
      focusDue: true,
      opener: before === jobId ? opener : active,
    })
  },

  setQuery: (query) => set({ query, message: null }),
  setResult: ({ current, total }) => set({ current, total }),
  focused: () => set({ focusDue: false }),
  close: () => set({ jobId: null, query: '', message: null, current: 0, total: 0, focusDue: false, opener: null }),

  leave(jobId) {
    const open = get().jobId
    if (open !== null && open !== jobId) get().close()
  },
}))

/** Text to compare, letter for letter as long as `text`: no case, no accents, every kind of space the same. */
export function foldText(text: string): string {
  return text
    .replace(/[^ -~\s]/g, (char) => char.normalize('NFD').charAt(0))
    .toLowerCase()
    .replace(/\s/g, ' ')
}

export type Span = [start: number, end: number]

/** Every place `query` is in `folded` (both through `foldText`), none overlapping. */
export function findText(folded: string, query: string): Span[] {
  const found: Span[] = []
  if (!query) return found
  for (let at = folded.indexOf(query); at >= 0; at = folded.indexOf(query, at + query.length)) {
    found.push([at, at + query.length])
  }
  return found
}

const LETTER = /[\p{L}\p{N}]/u

/** The places of each word of `query`, as the Chats page finds them: whole words, the last one may be unfinished. */
export function findWords(folded: string, query: string): Span[] {
  const words = query.split(' ').filter(Boolean)
  const found = words.flatMap((word, index) =>
    findText(folded, word).filter(([start, end]) => {
      const startsWord = !LETTER.test(word[0]!) || !LETTER.test(folded[start - 1] ?? '')
      const endsWord = index === words.length - 1 || !LETTER.test(word.at(-1)!) || !LETTER.test(folded[end] ?? '')
      return startsWord && endsWord
    }),
  )
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  // One word can be the start of another.
  return found.filter(([start], index) => index === 0 || start >= found[index - 1]![1])
}

/** The entry that is a conversation's `message`th with text (`ChatMatch.message`), by its number. */
export function messageSeq(entries: TranscriptEntry[], message: number): number | null {
  let left = message
  for (const { seq, item } of entries) {
    if ((item.kind === 'user' || item.kind === 'assistant') && item.text !== '' && --left === 0) return seq
  }
  return null
}

/** The place of the first match at or after `from`, else the last one; places are [unit, start]. */
export function matchFrom(places: Span[], from: Span): number {
  const next = places.findIndex(([unit, start]) => unit > from[0] || (unit === from[0] && start >= from[1]))
  return next >= 0 ? next : places.length - 1
}
