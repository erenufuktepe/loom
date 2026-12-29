/** How close to the bottom (px) still counts as reading the latest messages. */
const NEAR_BOTTOM = 160

/** A view this close (px) to its end is at it: heights are rounded. */
const AT_BOTTOM = 2

/**
 * Whether the reader is at a conversation's latest messages. Asked as they scroll, before new content arrives: a tall
 * message would otherwise look like they had scrolled away from it.
 */
export function followsAfterScroll(
  view: { scrollHeight: number; clientHeight: number; scrollTop: number },
  lastTop: number,
): boolean {
  const left = view.scrollHeight - view.scrollTop - view.clientHeight
  // The first step up already leaves: pulled back on every word, a reader never got away from a reply being written.
  return left < AT_BOTTOM || (left < NEAR_BOTTOM && view.scrollTop >= lastTop)
}
