import { createElement, lazy, useState, type ComponentType } from 'react'

export type LazyView<P> = ComponentType<P> & { preload(): Promise<unknown> }

/**
 * A component whose code loads on first use, or earlier with `preload`. Once loaded it renders at once, where plain
 * `lazy` would still show its fallback for a moment the first time.
 */
export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): LazyView<P> {
  let loaded: ComponentType<P> | null = null
  const preload = async () => (loaded ??= await load())
  const Lazy = lazy(async () => ({ default: await preload() })) as unknown as ComponentType<P>
  function View(props: P) {
    // Picked once per mount, so the code arriving doesn't remount the view.
    const [Picked] = useState<ComponentType<P>>(() => loaded ?? Lazy)
    return createElement(Picked, props)
  }
  return Object.assign(View, { preload })
}
