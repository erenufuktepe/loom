/** Limits and types for files sent with a message, checked in the message box and again in main. */

export const MAX_ATTACHMENTS = 10
const MB = 1024 * 1024
/** The largest image you can add. */
export const MAX_IMAGE_BYTES = 5 * MB
/** The largest image sent to Claude: as base64 it stays under the API's strictest limit (5 MB); bigger ones are shrunk. */
export const MAX_SENT_IMAGE_BYTES = 3.5 * MB
/** Claude scales images down to this long edge anyway. */
export const MAX_IMAGE_EDGE = 2576
export const MAX_FILE_BYTES = 20 * MB

export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** A file on its way to Claude. */
export interface AttachmentInput {
  name: string
  data: Uint8Array
}

/** A sent file as the conversation keeps it. `id` is also its file name in the job's attachment folder. */
export interface Attachment {
  id: string
  name: string
  /** An image is shown to Claude directly; any other file is copied to the job's machine for Claude to open. */
  kind: 'image' | 'file'
  size: number
}

/** The image format Claude can see, from the file's first bytes (a name can lie); null for any other file. */
export function imageType(data: Uint8Array): ImageType | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...data.subarray(start, end))
  if (data[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (ascii(0, 4) === 'GIF8') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return null
}
