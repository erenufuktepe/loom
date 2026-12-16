import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HousePicker } from '../../src/renderer/src/components/theme/spell/HousePicker'
import { PotionIcon } from '../../src/renderer/src/components/theme/spell/PotionIcon'
import { SpellEmblem } from '../../src/renderer/src/components/theme/spell/SpellEmblem'
import { HOUSES } from '../../src/renderer/src/state/houses'

const count = (html: string, part: string) => html.split(part).length - 1

afterEach(() => vi.unstubAllGlobals())

describe('PotionIcon', () => {
  it('draws the flask at 18px, liquid in --potion, outline in the trim colour, bubbling', () => {
    const html = renderToStaticMarkup(createElement(PotionIcon))
    expect(html).toContain('width="18"')
    expect(html).toContain('M5.4 12.5h9.2')
    expect(html).toContain('fill="var(--potion, var(--running))"')
    expect(html).toContain('stroke="var(--accent-line, var(--accent))"')
    expect(html).toContain('aria-hidden="true"')
    expect(count(html, '<animate ')).toBe(7)
  })

  it('offsets every animation by the delay', () => {
    const html = renderToStaticMarkup(createElement(PotionIcon, { size: 24, delay: '-0.6s' }))
    expect(html).toContain('width="24"')
    expect(html).toContain('begin="-0.6s"')
    expect(html).toContain('begin="-1.1s"')
    expect(html).toContain('begin="-1.5s"')
    expect(html).not.toContain('begin="0s"')
  })

  it('stands still, bubbles part way up, when reduced motion is asked for', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const html = renderToStaticMarkup(createElement(PotionIcon))
    expect(html).not.toContain('<animate')
    expect(count(html, '<circle ')).toBe(3)
  })
})

describe('SpellEmblem', () => {
  it('draws the open book and star in the trim colour', () => {
    const html = renderToStaticMarkup(createElement(SpellEmblem, { size: 52 }))
    expect(html).toContain('width="52"')
    expect(html).toContain('viewBox="0 0 40 40"')
    expect(count(html, '<path ')).toBe(3)
    expect(html).toContain('var(--accent-line, var(--accent))')
  })
})

describe('HousePicker', () => {
  const render = (value: 'ember' | 'grove' | 'tide' | 'gale') =>
    renderToStaticMarkup(createElement(HousePicker, { value, onChange: () => {} }))

  it('is a radiogroup of the four houses with the picked one checked and focusable', () => {
    const html = render('tide')
    expect(html).toContain('role="radiogroup"')
    expect(count(html, 'role="radio"')).toBe(4)
    expect(count(html, 'aria-checked="true"')).toBe(1)
    expect(count(html, 'aria-checked="false"')).toBe(3)
    expect(html).toMatch(/aria-checked="true" aria-label="Tide"[^>]*tabindex="0"/)
    expect(count(html, 'tabindex="-1"')).toBe(3)
  })

  it('shows each house name, traits, crest and a join button, and "✓ Your house" on the picked one', () => {
    const html = render('grove')
    for (const house of HOUSES) {
      expect(html).toContain(`>${house.label}</h2>`)
      expect(html).toContain(house.traits)
      expect(html).toContain(house.crest)
    }
    expect(html).toContain('✓ Your house')
    expect(html).not.toContain('Join Grove')
    expect(html).toContain('Join Ember')
    expect(html).toContain('Join Tide')
    expect(html).toContain('Join Gale')
  })

  it('tints the picked card with its house colours', () => {
    const html = render('ember')
    expect(html).toContain('background:rgba(179, 50, 43, 0.16)')
    expect(count(html, 'class="house-picker-card selected"')).toBe(1)
  })
})
