import { findText, findWords, foldText, matchFrom, type Span } from '../state/find'

/** Mutations are gathered this long, so a reply being written doesn't search on every word. */
const REFRESH_MS = 150
/** Room kept between the current match and the edges of the view; the find bar covers the top. */
const MARGIN_TOP = 56
const MARGIN_BOTTOM = 24
/** Blocks not shown yet have a guessed height, so where a match is settles over a few frames. */
const REVEAL_FRAMES = 6

/** Finished tool calls folded into one line. */
const FOLDED = '.step-group'

/** Elements that don't end a run of text: a match may cross their edges. */
const INLINE = new Set(['A', 'CODE', 'SPAN', 'STRONG', 'EM', 'DEL', 'SUP', 'SUB', 'INPUT'])

/** A direct child of the scroller (a block of rows, the reply being written, an approval) with its text. */
interface Unit {
  text: string
  nodes: Text[]
  /** Where each node starts in `text`. */
  starts: number[]
  spans: Span[]
  ranges: StaticRange[]
}

interface Options {
  scroller: HTMLElement
  onResult(result: { current: number; total: number }): void
  /** The row a chat opened from the Chats page starts at, once it's there. */
  target(message: number): Element | null
  /** The view shows a match, scrolled to it or not. */
  onReveal(): void
}

/**
 * Finds text in a conversation as it shows, without touching the DOM: matches are painted by the CSS Custom Highlight
 * API. Each unit's text is read once and again only after it changed.
 */
export class TranscriptFinder {
  private readonly units = new Map<Element, Unit>()
  private readonly dirty = new Set<Element>()
  private readonly all = new Highlight()
  private readonly one = new Highlight()
  private readonly observer: MutationObserver
  private timer: ReturnType<typeof setTimeout> | undefined
  private frame = 0
  private query = ''
  private words = false
  /** The message to start at, until its row has rendered. */
  private message: number | null = null
  /** The current match. */
  private at: { unit: Element; start: number } | null = null
  private current = 0
  /** The folded steps opened to show a match, closed again when it moves on. */
  private opened: HTMLDetailsElement | null = null

  constructor(private readonly options: Options) {
    this.observer = new MutationObserver((records) => this.changed(records))
    // `open`: a tool call's output shows.
    this.observer.observe(options.scroller, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['open'],
    })
    this.one.priority = 1
    CSS.highlights.set('find', this.all)
    CSS.highlights.set('find-current', this.one)
  }

  destroy(): void {
    this.observer.disconnect()
    clearTimeout(this.timer)
    cancelAnimationFrame(this.frame)
    CSS.highlights.delete('find')
    CSS.highlights.delete('find-current')
  }

  search(query: string, message: number | null): void {
    this.query = foldText(query.trim())
    this.words = false
    this.message = this.query ? message : null
    this.read()
    this.findAll()
    this.settle(true)
  }

  /** Goes to the next (1) or previous (-1) match, round the ends. */
  step(by: 1 | -1): void {
    this.message = null
    // The text may have changed since the last look: a reply being written also gets shorter, as Markdown closes.
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.refresh()
    }
    const places = this.places()
    if (places.length === 0) return
    this.show(places, (this.current - 1 + by + places.length) % places.length, true)
  }

  private changed(records: MutationRecord[]): void {
    const { scroller } = this.options
    for (const { target } of records) {
      let node: Node | null = target
      while (node && node !== scroller && node.parentNode !== scroller) node = node.parentNode
      if (node instanceof Element && node !== scroller) this.dirty.add(node)
    }
    this.timer ??= setTimeout(() => this.refresh(), this.message === null ? REFRESH_MS : 0)
  }

  private refresh(): void {
    this.timer = undefined
    for (const unit of this.read()) this.find(unit)
    this.settle(false)
  }

  /** Reads the units that are new or changed, and returns them. */
  private read(): Unit[] {
    const children = [...this.options.scroller.children]
    const present = new Set(children)
    for (const [element, unit] of this.units) {
      if (present.has(element) && !this.dirty.has(element)) continue
      for (const range of unit.ranges) this.all.delete(range)
      this.units.delete(element)
    }
    this.dirty.clear()
    const fresh: Unit[] = []
    for (const element of children) {
      if (this.units.has(element)) continue
      const unit = readUnit(element)
      this.units.set(element, unit)
      fresh.push(unit)
    }
    return fresh
  }

  private findAll(): void {
    this.all.clear()
    for (const unit of this.units.values()) this.find(unit)
  }

  private find(unit: Unit): void {
    unit.spans = this.words ? findWords(unit.text, this.query) : findText(unit.text, this.query)
    unit.ranges = toRanges(unit)
    for (const range of unit.ranges) this.all.add(range)
  }

  /** Every match in reading order, as [unit, start]. */
  private places(): Span[] {
    return this.ordered().flatMap(({ unit }, index) => unit.spans.map(([start]): Span => [index, start]))
  }

  private ordered(): { element: Element; unit: Unit }[] {
    return [...this.options.scroller.children].flatMap((element) => {
      const unit = this.units.get(element)
      return unit ? [{ element, unit }] : []
    })
  }

  /** Picks the current match again after the matches changed. `reveal`: scroll to it. */
  private settle(reveal: boolean): void {
    if (this.message !== null) {
      const row = this.options.target(this.message)
      if (!row) return this.report(0, this.places().length)
      this.message = null
      return this.startAt(row)
    }
    const places = this.places()
    const units = this.ordered()
    const unit = this.at ? units.findIndex(({ element }) => element === this.at?.unit) : -1
    let index: number
    if (this.at && unit >= 0) index = matchFrom(places, [unit, this.at.start])
    else if (this.at && this.current > 0) index = Math.min(this.current, places.length) - 1
    else index = this.firstOnScreen(units)
    this.show(places, index, reveal)
  }

  /** The search of the Chats page starts at the message it found, by word when the words aren't together there. */
  private startAt(row: Element): void {
    const inRow = () => {
      const index = this.ordered().findIndex(({ element }) => element.contains(row))
      const unit = this.ordered()[index]?.unit
      const span = unit?.spans.find((_span, at) => row.contains(unit.ranges[at]!.startContainer))
      return span && ([index, span[0]] as Span)
    }
    let place = inRow()
    if (!place) {
      this.words = true
      this.findAll()
      place = inRow()
    }
    const places = this.places()
    if (place) return this.show(places, matchFrom(places, place), true)
    // What was found doesn't show (a link's address): the message itself does.
    this.report(0, places.length)
    row.scrollIntoView({ block: 'center' })
  }

  /** The first match from the top of what's on screen, else the last. */
  private firstOnScreen(units: { element: Element; unit: Unit }[]): number {
    const { top } = this.options.scroller.getBoundingClientRect()
    let before = 0
    for (const { element, unit } of units) {
      if (element.getBoundingClientRect().bottom > top) {
        const shown = unit.ranges.findIndex((range) => placeOf(toLive(range)).bottom > top)
        if (shown >= 0) return before + shown
      }
      before += unit.spans.length
    }
    return before - 1
  }

  /** Makes the match at `index` current; -1 for none. */
  private show(places: Span[], index: number, reveal: boolean): void {
    this.one.clear()
    this.report(index + 1, places.length)
    const place = places[index]
    if (!place) {
      // What was current stays the place to go on from while you type.
      return
    }
    const { element, unit } = this.ordered()[place[0]]!
    this.at = { unit: element, start: place[1] }
    const range = toLive(unit.ranges[unit.spans.findIndex(([start]) => start === place[1])]!)
    this.one.add(range)
    if (!reveal) return
    this.unfold(range)
    this.reveal(range, REVEAL_FRAMES)
  }

  private unfold(range: Range): void {
    const folded = foldedAround(range)
    if (this.opened && this.opened !== folded) {
      this.opened.open = false
      this.opened = null
    }
    if (!folded || folded.open) return
    folded.open = true
    this.opened = folded
  }

  private report(current: number, total: number): void {
    this.current = current
    this.options.onResult({ current, total })
  }

  private reveal(range: Range, frames: number): void {
    cancelAnimationFrame(this.frame)
    const { scroller } = this.options
    const view = scroller.getBoundingClientRect()
    const box = range.startContainer.parentElement?.closest('pre')
    if (box) {
      const [inner, match] = [box.getBoundingClientRect(), range.getBoundingClientRect()]
      if (match.left < inner.left || match.right > inner.right) box.scrollLeft += match.left - inner.left - inner.width / 3
      if (match.top < inner.top || match.bottom > inner.bottom) box.scrollTop += match.top - inner.top - inner.height / 3
    }
    const match = range.getBoundingClientRect()
    if (match.top < view.top + MARGIN_TOP || match.bottom > view.bottom - MARGIN_BOTTOM) {
      scroller.scrollTop += match.top - view.top - view.height / 3
    }
    // On every frame: the scroll above, reported one later, may have reached the end, which is followed again.
    this.options.onReveal()
    if (frames > 0) this.frame = requestAnimationFrame(() => this.reveal(range, frames - 1))
  }
}

function readUnit(root: Element): Unit {
  const unit: Unit = { text: '', nodes: [], starts: [], spans: [], ranges: [] }
  const visit = (node: Node) => {
    if (node instanceof Text) {
      unit.nodes.push(node)
      unit.starts.push(unit.text.length)
      unit.text += foldText(node.data)
      return
    }
    if (!(node instanceof Element) || node.tagName === 'BUTTON' || node.getAttribute('aria-hidden') === 'true') return
    if (node instanceof SVGElement) return
    // A tool call's name and what it works on are apart.
    const apart = !INLINE.has(node.tagName) || node.parentElement?.tagName === 'SUMMARY'
    // Folded text has no line breaks, so a match never crosses one.
    if (apart) unit.text += '\n'
    // The steps folded into one line are read all the same: showing a match opens them.
    const closed = node instanceof HTMLDetailsElement && !node.open && !node.matches(FOLDED)
    for (const child of node.childNodes) {
      if (!closed || (child instanceof Element && child.tagName === 'SUMMARY')) visit(child)
    }
    if (apart) unit.text += '\n'
  }
  visit(root)
  return unit
}

/** The unit's matches as ranges; both are in reading order. */
function toRanges({ spans, nodes, starts }: Unit): StaticRange[] {
  let node = 0
  return spans.map(([start, end]) => {
    while (node + 1 < nodes.length && starts[node + 1]! <= start) node++
    let last = node
    while (last + 1 < nodes.length && starts[last + 1]! < end) last++
    return new StaticRange({
      startContainer: nodes[node]!,
      startOffset: start - starts[node]!,
      endContainer: nodes[last]!,
      endOffset: end - starts[last]!,
    })
  })
}

function foldedAround(range: Range): HTMLDetailsElement | null {
  return range.startContainer.parentElement?.closest<HTMLDetailsElement>(FOLDED) ?? null
}

/** Where a match is on screen; one in folded steps is at their line. */
function placeOf(range: Range): DOMRect {
  const folded = foldedAround(range)
  return folded && !folded.open ? folded.getBoundingClientRect() : range.getBoundingClientRect()
}

function toLive(range: StaticRange): Range {
  const live = document.createRange()
  live.setStart(range.startContainer, range.startOffset)
  live.setEnd(range.endContainer, range.endOffset)
  return live
}
