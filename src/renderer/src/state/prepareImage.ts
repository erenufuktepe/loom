import { MAX_IMAGE_EDGE, MAX_SENT_IMAGE_BYTES } from '@shared/attachments'
import type { PrepareImage } from './attachments'

/** Leaves an image as it is when Claude can take it, else scales it down and saves it as WebP. */
export const prepareImage: PrepareImage = async (data, type) => {
  const original = new Blob([data], { type })
  const bitmap = await createImageBitmap(original)
  try {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && data.length <= MAX_SENT_IMAGE_BYTES) return { data, preview: await dataUrl(original) }
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
    const smaller = await canvas.convertToBlob({ type: 'image/webp', quality: 0.92 })
    return { data: new Uint8Array(await smaller.arrayBuffer()), preview: await dataUrl(smaller) }
  } finally {
    bitmap.close()
  }
}

/** The page's content policy allows data: images, not blob: ones. */
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'))
    reader.readAsDataURL(blob)
  })
}
