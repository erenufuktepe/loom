/** How close to the bottom (px) still counts as reading the latest messages. */
const NEAR_BOTTOM = 160

/**
 * Whether the reader is at a conversation's latest messages. Asked as they scroll, before new content arrives: a tall
 * message would otherwise look like they had scrolled away from it.
 */
export function nearBottom(view: { scrollHeight: number; clientHeight: number; scrollTop: number }): boolean {
  return view.scrollHeight - view.scrollTop - view.clientHeight < NEAR_BOTTOM
}
