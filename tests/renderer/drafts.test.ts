import { beforeEach, describe, expect, it } from 'vitest'
import type { DraftAttachment } from '../../src/renderer/src/state/attachments'
import { EMPTY_DRAFT, restored, useDrafts, type NewJobForm } from '../../src/renderer/src/state/drafts'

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
