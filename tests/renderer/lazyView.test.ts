import { createElement, Suspense } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { lazyView } from '../../src/renderer/src/components/lazyView'

describe('lazyView', () => {
  const Hello = ({ name }: { name: string }) => createElement('b', null, name)
  const html = (View: ReturnType<typeof lazyView<{ name: string }>>) =>
    renderToStaticMarkup(createElement(Suspense, { fallback: 'loading' }, createElement(View, { name: 'Loom' })))

  it('shows the fallback until loaded, and renders at once after a preload', async () => {
    const load = vi.fn(async () => Hello)
    const View = lazyView(load)
    expect(load).not.toHaveBeenCalled()
    expect(html(View)).toContain('loading')
    await View.preload()
    expect(html(View)).toBe('<b>Loom</b>')
  })

  it('tries again after a failed load', async () => {
    const load = vi.fn(async () => Hello).mockRejectedValueOnce(new Error('gone'))
    const View = lazyView(load)
    await expect(View.preload()).rejects.toThrow('gone')
    await View.preload()
    expect(html(View)).toBe('<b>Loom</b>')
  })
})
