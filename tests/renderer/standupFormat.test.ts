import { describe, expect, it } from 'vitest'
import { cardKeyParts, parseStandup, postedLink } from '../../src/renderer/src/state/standupFormat'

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

describe('cardKeyParts', () => {
  it('picks out card keys so they can be links', () => {
    expect(cardKeyParts('PLAT-1, PLAT-22 Fixed it')).toEqual([
      { key: 'PLAT-1' },
      { text: ', ' },
      { key: 'PLAT-22' },
      { text: ' Fixed it' },
    ])
  })

  it('leaves text without keys alone', () => {
    expect(cardKeyParts('Meetings')).toEqual([{ text: 'Meetings' }])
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
