import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftAttachment } from '../../src/renderer/src/state/attachments'
import { EMPTY_DRAFT, restored, sendDraft, useDrafts, type NewJobForm } from '../../src/renderer/src/state/drafts'

const file = (name: string): DraftAttachment => ({ key: name, name, data: new Uint8Array(), preview: null })
const drafts = () => useDrafts.getState()

beforeEach(() => useDrafts.setState({ drafts: {}, newJob: null }))

describe('drafts', () => {
  it('keeps one per tab and forgets empty ones', () => {
    drafts().update('job:a', () => ({ text: 'hello' }))
    drafts().update('job:b', () => ({ text: 'other' }))
    drafts().update('job:b', () => ({ text: '' }))
    expect(drafts().drafts).toEqual({ 'job:a': { ...EMPTY_DRAFT, text: 'hello' } })
  })

  it("hands what was typed while a chat started to the job's box, ready to send", () => {
    drafts().update('general', () => ({ text: 'and another thing', busy: true }))
    drafts().move('general', 'job:a')
    drafts().update('general', () => ({ busy: false }))
    expect(drafts().drafts).toEqual({ 'job:a': { ...EMPTY_DRAFT, text: 'and another thing' } })
  })

  it('puts a message that failed to send in front of what was typed since', () => {
    const sent = { text: 'first', files: [file('a.png')] }
    expect(restored(sent, EMPTY_DRAFT)).toEqual(sent)
    const both = restored(sent, { ...EMPTY_DRAFT, text: 'second', files: [file('b.png')] })
    expect(both.text).toBe('first\n\nsecond')
    expect(both.files.map((entry) => entry.name)).toEqual(['a.png', 'b.png'])
  })

  it('empties the box while a message is sent, and puts it back when that fails', async () => {
    drafts().update('watch:a', () => ({ text: ' hello ', files: [file('a.png')] }))
    const send = vi.fn(() => {
      expect(drafts().drafts['watch:a']).toMatchObject({ text: '', files: [], busy: true })
      // Typed while it's on its way; sending that waits.
      drafts().update('watch:a', () => ({ text: 'more' }))
      void sendDraft('watch:a', send)
      return Promise.reject(new Error('No connection'))
    })
    await sendDraft('watch:a', send)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('hello', [{ name: 'a.png', data: new Uint8Array() }])
    expect(drafts().drafts['watch:a']).toMatchObject({ text: 'hello\n\nmore', error: 'No connection', busy: false })
    await sendDraft('watch:a', () => Promise.resolve())
    expect(drafts().drafts).toEqual({})
  })

  it('changes only the New job form it was opened for', () => {
    drafts().putNewJob('p1:', { prompt: 'Fix it', submitting: true } as NewJobForm)
    expect(drafts().patchNewJob('p2:', { prompt: 'x' })).toBe(false)
    expect(drafts().patchNewJob('p1:', { submitting: false })).toBe(true)
    expect(drafts().newJob?.form).toEqual({ prompt: 'Fix it', submitting: false })
    drafts().dropNewJob()
    expect(drafts().patchNewJob('p1:', { prompt: 'late' })).toBe(false)
    expect(drafts().newJob).toBeNull()
  })
})
