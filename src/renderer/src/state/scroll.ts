/** How close to the bottom (px) still counts as reading the latest messages. */
const NEAR_BOTTOM = 160

/**
 * Whether a conversation should scroll to its latest message: always when it first fills in (an opened chat starts
 * at the end), afterwards only while the reader is near the bottom, so reading older messages isn't interrupted.
 */
export function followsBottom(
  view: { scrollHeight: number; clientHeight: number; scrollTop: number },
  { firstFill }: { firstFill: boolean },
): boolean {
  return firstFill || view.scrollHeight - view.scrollTop - view.clientHeight < NEAR_BOTTOM
}
