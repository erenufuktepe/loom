import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RealmEmblem } from '../../../../src/renderer/src/components/theme/realm/RealmEmblem'
import { RingIcon } from '../../../../src/renderer/src/components/theme/realm/RingIcon'
import { VineOrnament } from '../../../../src/renderer/src/components/theme/realm/VineOrnament'

const ids = (html: string) => [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])

afterEach(() => vi.unstubAllGlobals())

describe('RingIcon', () => {
  it('gives each ring its own gradient ids and points at them', () => {
    const html = renderToStaticMarkup(createElement(Fragment, null, createElement(RingIcon), createElement(RingIcon)))
    const all = ids(html)
    expect(all).toHaveLength(4)
    expect(new Set(all).size).toBe(4)
    for (const id of all) expect(id).toMatch(/^[A-Za-z0-9_-]+$/)
    for (const id of all) expect(html).toContain(`url(#${id})`)
  })

  it('applies size and delay, 18 by default', () => {
    expect(renderToStaticMarkup(createElement(RingIcon))).toContain('width="18" height="18"')
    const html = renderToStaticMarkup(createElement(RingIcon, { size: 24, delay: '-0.8s' }))
    expect(html).toContain('width="24" height="24"')
    expect(html).toContain('begin="-0.8s"')
    expect(html).toContain('<animate')
  })

  it('holds still when reduced motion is asked for', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const html = renderToStaticMarkup(createElement(RingIcon, { delay: '-1s' }))
    expect(html).not.toContain('<animate')
    expect(html).toContain('stroke-dasharray')
  })
})

describe('RealmEmblem', () => {
  it('renders the sprig in the accent colour', () => {
    const html = renderToStaticMarkup(createElement(RealmEmblem, { size: 52 }))
    expect(html).toContain('width="52" height="52"')
    expect(html).toContain('var(--accent)')
    expect(html).toContain('aria-hidden="true"')
  })
})

describe('VineOrnament', () => {
  it('renders hidden from screen readers, 180 wide by default', () => {
    const html = renderToStaticMarkup(createElement(VineOrnament))
    expect(html).toContain('width="180" height="29"')
    expect(html).toContain('aria-hidden="true"')
    expect(renderToStaticMarkup(createElement(VineOrnament, { width: 220 }))).toContain('width="220" height="36"')
  })
})
