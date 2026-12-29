/** Digits and + on a 3×5 grid, a row per string. */
const GLYPHS: Record<string, string[]> = {
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '..#', '..#'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '+': ['...', '.#.', '###', '.#.', '...'],
}

export const BADGE_SIZE = 32
/** Amber with dark ink, as the app marks what needs you. */
const FILL = [0xf2, 0xb8, 0x4b] as const
const INK = [0x1b, 0x14, 0x07] as const

/**
 * The taskbar badge Windows shows over Loom's icon (it has no number of its own there): a disc with the count, 9+ from
 * ten on. `BADGE_SIZE` pixels square, premultiplied BGRA as `nativeImage.createFromBitmap` takes it.
 */
export function badgeBitmap(count: number): Buffer {
  const pixels = Buffer.alloc(BADGE_SIZE * BADGE_SIZE * 4)
  const middle = (BADGE_SIZE - 1) / 2
  for (let y = 0; y < BADGE_SIZE; y++) {
    for (let x = 0; x < BADGE_SIZE; x++) {
      // One pixel of soft edge.
      const cover = Math.min(1, Math.max(0, BADGE_SIZE / 2 - Math.hypot(x - middle, y - middle)))
      put(pixels, x, y, FILL, cover)
    }
  }
  const text = count > 9 ? '9+' : String(count)
  const scale = text.length > 1 ? 3 : 4
  const width = (text.length * 4 - 1) * scale
  const left = Math.round((BADGE_SIZE - width) / 2)
  const top = Math.round((BADGE_SIZE - 5 * scale) / 2)
  for (const [index, character] of [...text].entries()) {
    for (const [row, line] of (GLYPHS[character] ?? []).entries()) {
      for (const [column, mark] of [...line].entries()) {
        if (mark !== '#') continue
        for (let step = 0; step < scale * scale; step++) {
          const x = left + (index * 4 + column) * scale + (step % scale)
          put(pixels, x, top + row * scale + Math.floor(step / scale), INK, 1)
        }
      }
    }
  }
  return pixels
}

function put(pixels: Buffer, x: number, y: number, [red, green, blue]: readonly [number, number, number], cover: number): void {
  const at = (y * BADGE_SIZE + x) * 4
  pixels.set([blue, green, red, 255].map((value) => Math.round(value * cover)), at)
}
