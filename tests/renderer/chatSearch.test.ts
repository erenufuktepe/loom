import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMatch } from '@shared/models'
import { SEARCH_DELAY_MS, snippetParts, useChatSearch } from '../../src/renderer/src/state/chatSearch'
import { useLoom } from '../../src/renderer/src/state/store'

const match = (jobId: string): ChatMatch => ({ jobId, snippet: jobId, matches: [], message: 1 })
const state = () => useChatSearch.getState()
const type = (query: string, projectId: string | null = null) => state().search({ query, projectId })

describe('useChatSearch', () => {
  let answers: { query: string; resolve: (matches: ChatMatch[]) => void; reject: (error: Error) => void }[]
  const search = vi.fn(
    (query: string, _projectId: string | null) =>
      new Promise<ChatMatch[]>((resolve, reject) => answers.push({ query, resolve, reject })),
  )

  beforeEach(() => {
    vi.useFakeTimers()
    answers = []
    search.mockClear()
    ;(globalThis as { window?: unknown }).window = { loom: { jobs: { search } } }
    type('')
  })

  afterEach(() => {
    type('')
    vi.useRealTimers()
    delete (globalThis as { window?: unknown }).window
  })

  it('searches once typing pauses', async () => {
    type('ca')
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 1)
    type('cache', 'p1')
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 1)
    expect(search).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(search.mock.calls).toEqual([['cache', 'p1']])
    expect(state().searching).toBe(true)
    answers[0]!.resolve([match('a')])
    await vi.advanceTimersByTimeAsync(0)
    expect(state()).toMatchObject({ matches: [match('a')], searching: false, error: null })
  })

  it('drops an answer to an older query, also after clearing', async () => {
    type('one')
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    type('two')
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    answers[1]!.resolve([match('two')])
    await vi.advanceTimersByTimeAsync(0)
    answers[0]!.resolve([match('one')])
    await vi.advanceTimersByTimeAsync(0)
    expect(state().matches).toEqual([match('two')])
    type('three')
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    type(' ')
    expect(state()).toMatchObject({ matches: [], searching: false })
    answers[2]!.resolve([match('three')])
    await vi.advanceTimersByTimeAsync(0)
    expect(state().matches).toEqual([])
  })

  it('says why a search failed, until the next one works', async () => {
    type('one')
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    answers[0]!.reject(new Error('disk error'))
    await vi.advanceTimersByTimeAsync(0)
    expect(state()).toMatchObject({ matches: [], searching: false, error: 'disk error' })
    type('two')
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    answers[1]!.resolve([])
    await vi.advanceTimersByTimeAsync(0)
    expect(state().error).toBeNull()
  })

  it('finish searches at once, and waits for a search already out', async () => {
    type('one')
    let done = 0
    void state().finish().then(() => done++)
    void state().finish().then(() => done++)
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    expect(search).toHaveBeenCalledTimes(1)
    expect(done).toBe(0)
    answers[0]!.resolve([match('one')])
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(2)
    expect(state().matches).toEqual([match('one')])
  })

  it("follows the Chats page's query and repo", async () => {
    useLoom.getState().setHistoryFilter({ query: 'cache' })
    useLoom.getState().setHistoryFilter({ projectId: 'p1' })
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS)
    expect(search.mock.calls).toEqual([['cache', 'p1']])
    answers[0]!.resolve([match('a')])
    await vi.advanceTimersByTimeAsync(0)
    useLoom.getState().showHistory('p2')
    expect(state().matches).toEqual([])
  })
})

describe('snippetParts', () => {
  it('cuts the text at its matches', () => {
    const parts = snippetParts({ snippet: 'cold cache, cold', matches: [[0, 4], [12, 16]] })
    expect(parts).toEqual([
      { text: 'cold', found: true },
      { text: ' cache, ', found: false },
      { text: 'cold', found: true },
    ])
  })

  it('is one part without matches', () => {
    expect(snippetParts({ snippet: 'cold', matches: [] })).toEqual([{ text: 'cold', found: false }])
  })
})
