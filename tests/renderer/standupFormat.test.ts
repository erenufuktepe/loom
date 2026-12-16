import { describe, expect, it } from 'vitest'
import { notPostedReason, parseStandup, postedLink } from '../../src/renderer/src/state/standupFormat'

describe('parseStandup', () => {
  it('splits the post into sections under its bold headings', () => {
    const text = '*Yesterday*\n• PLAT-1 Fixed login\n• Meetings\n\n*Today*\n• PLAT-2 Start upload retry\n*Roadblocks*\n• None'
    expect(parseStandup(text)).toEqual([
      { heading: 'Yesterday', items: ['PLAT-1 Fixed login', 'Meetings'] },
      { heading: 'Today', items: ['PLAT-2 Start upload retry'] },
      { heading: 'Roadblocks', items: ['None'] },
    ])
  })

  it('keeps lines before any heading, and dash bullets, as items', () => {
    expect(parseStandup('Quick note\n- one\n*Today*\n-  two')).toEqual([
      { heading: null, items: ['Quick note', 'one'] },
      { heading: 'Today', items: ['two'] },
    ])
  })
})

describe('postedLink', () => {
  it('finds the Slack link to the posted reply', () => {
    const reply = 'Posted in the thread: <https://team.slack.com/archives/C01/p123?thread_ts=1.2|link>.'
    expect(postedLink(reply)).toBe('https://team.slack.com/archives/C01/p123?thread_ts=1.2')
  })

  it('returns null when the reply has no Slack link', () => {
    expect(postedLink("The bot hasn't posted today's thread yet.")).toBeNull()
  })
})

describe('notPostedReason', () => {
  it('drops a leading "Not posted." and the draft code block', () => {
    const reply = 'Not posted. Slack is disconnected.\n\nThe draft is still there for copy-paste:\n\n```\n*Today*\n• work\n```\n'
    expect(notPostedReason(reply)).toBe('Slack is disconnected.\n\nThe draft is still there for copy-paste')
  })

  it('falls back when nothing is left', () => {
    expect(notPostedReason('')).toBe('It did not post.')
    expect(notPostedReason('Not posted.')).toBe('It did not post.')
  })
})
