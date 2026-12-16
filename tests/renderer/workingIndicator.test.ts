import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ThemeId } from '../../src/renderer/src/state/theme'
import { WorkingIndicator } from '../../src/renderer/src/components/theme/WorkingIndicator'
import { WorkingIcon } from '../../src/renderer/src/components/theme/WorkingIcon'
import { ThemeEmblem } from '../../src/renderer/src/components/theme/ThemeEmblem'
import { WorkingBar } from '../../src/renderer/src/components/theme/WorkingBar'

const indicator = (theme?: ThemeId) =>
  renderToStaticMarkup(
    createElement(WorkingIndicator, { width: 72, height: 38, fallback: createElement('i', null, 'mark'), theme }),
  )
const icon = (theme?: ThemeId) =>
  renderToStaticMarkup(createElement(WorkingIcon, { title: 'Thinking…', delay: '-0.37s', theme }))
const emblem = (theme?: ThemeId) => renderToStaticMarkup(createElement(ThemeEmblem, { theme }))
const bar = (theme?: ThemeId) => renderToStaticMarkup(createElement(WorkingBar, { theme }))

describe('WorkingIndicator', () => {
  it("follows the picked theme, Dark Modern by default, which shows the place's own mark", () => {
    expect(indicator()).toBe('<i>mark</i>')
    expect(indicator('modern')).toBe('<i>mark</i>')
  })

  it('shows the light-blade duel in Hyperspace', () => {
    expect(indicator('hyper')).toContain('class="light-duel"')
    expect(indicator('hyper')).toContain('width:72px')
  })

  it('shows the spell duel in Spellbook and the party wizard in Ancient Realm', () => {
    expect(indicator('spell')).toContain('wizard-duel')
    expect(indicator('realm')).toContain('party-wizard')
  })
})

describe('WorkingIcon', () => {
  it('is the running dot in Dark Modern', () => {
    expect(icon()).toContain('dot dot-running')
    expect(icon('modern')).toContain('Thinking…')
  })

  it('is the crossed blades in Hyperspace, animated from the row delay', () => {
    expect(icon('hyper')).toContain('crossed-blades')
    expect(icon('hyper')).toContain('begin="-0.37s"')
  })

  it('is the potion in Spellbook and the ring in Ancient Realm', () => {
    expect(icon('spell')).toContain('potion-icon')
    expect(icon('realm')).toContain('ring-icon')
  })
})

describe('ThemeEmblem', () => {
  it("is each theme's own mark", () => {
    expect(emblem()).toContain('app-mark')
    expect(emblem('hyper')).toContain('hyper-emblem')
    expect(emblem('spell')).toContain('spell-emblem')
    expect(emblem('realm')).toContain('realm-emblem')
  })
})

describe('WorkingBar', () => {
  it('shows in every theme but Dark Modern', () => {
    expect(bar()).toBe('')
    for (const theme of ['hyper', 'spell', 'realm'] as const) expect(bar(theme)).toContain('working-bar')
  })
})
