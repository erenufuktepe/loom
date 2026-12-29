import { create } from 'zustand'
import type { ChatMatch } from '@shared/models'
import type { HistoryFilter } from './history'
import { errorText } from './hosts'

/** How long typing must pause before the conversations are searched. */
export const SEARCH_DELAY_MS = 150

interface ChatSearchState {
  /** The last answer; it stays while a newer one is on its way, so the list doesn't flicker as you type. */
  matches: ChatMatch[]
  searching: boolean
  error: string | null
  /** Searches the conversations once typing pauses; an empty query clears the answer at once. */
  search(filter: HistoryFilter): void
  /** Searches now if a search is due, and waits for the answer. */
  finish(): Promise<void>
}

/** What was said in the chats, for the Chats page: its search field and repo chips call `search`. */
export const useChatSearch = create<ChatSearchState>()((set) => {
  let latest = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let due: (() => Promise<void>) | null = null
  let running: Promise<void> = Promise.resolve()

  const start = () => {
    clearTimeout(timer)
    if (due) running = due()
    due = null
    return running
  }

  return {
    matches: [],
    searching: false,
    error: null,

    search({ query, projectId }) {
      const mine = ++latest
      clearTimeout(timer)
      due = null
      if (!query.trim()) {
        set({ matches: [], searching: false, error: null })
        return
      }
      set({ searching: true })
      due = async () => {
        try {
          const matches = await window.loom.jobs.search(query, projectId)
          if (mine === latest) set({ matches, searching: false, error: null })
        } catch (error) {
          if (mine === latest) set({ matches: [], searching: false, error: errorText(error) })
        }
      }
      timer = setTimeout(() => void start(), SEARCH_DELAY_MS)
    },

    finish: start,
  }
})

export interface SnippetPart {
  text: string
  found: boolean
}

/** A snippet cut where its matches start and end, for highlighting. */
export function snippetParts({ snippet, matches }: Pick<ChatMatch, 'snippet' | 'matches'>): SnippetPart[] {
  const parts: SnippetPart[] = []
  let at = 0
  for (const [start, end] of matches) {
    parts.push({ text: snippet.slice(at, start), found: false }, { text: snippet.slice(start, end), found: true })
    at = end
  }
  parts.push({ text: snippet.slice(at), found: false })
  return parts.filter((part) => part.text !== '')
}
