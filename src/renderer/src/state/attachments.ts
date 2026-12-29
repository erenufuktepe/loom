import {
  imageType,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  type AttachmentInput,
  type ImageType,
} from '@shared/attachments'

/** A file added to a message that isn't sent yet. */
export interface DraftAttachment extends AttachmentInput {
  key: string
  /** A data URL for an image; null for any other file. */
  preview: string | null
}

/** Makes an image ready to send, shrinking it when Claude couldn't take it; rejects when it can't be decoded. */
export type PrepareImage = (data: Uint8Array<ArrayBuffer>, type: ImageType) => Promise<{ data: Uint8Array; preview: string }>

/**
 * Whether a paste adds its files instead of its text. Text copied from an office app comes with a picture of itself
 * (both plain text and HTML), and there the text is what you meant; a file copied in the file manager has its name
 * as plain text, and an image copied in a browser has only HTML.
 */
export function pastesFiles(clipboard: { types: readonly string[]; fileCount: number }): boolean {
  const { types, fileCount } = clipboard
  return fileCount > 0 && !(types.includes('text/plain') && types.includes('text/html'))
}

/** Reads added files, up to what still fits in the message; each one that can't be added gives a problem to show. */
export async function readAttachments(
  files: File[],
  alreadyAdded: number,
  prepareImage: PrepareImage,
): Promise<{ added: DraftAttachment[]; problems: string[] }> {
  const room = Math.max(0, MAX_ATTACHMENTS - alreadyAdded)
  const added: DraftAttachment[] = []
  const problems: string[] = []
  if (files.length > room) problems.push(`A message can have up to ${MAX_ATTACHMENTS} files.`)
  for (const file of files.slice(0, room)) {
    const result = await readOne(file, prepareImage)
    if (typeof result === 'string') problems.push(result)
    else added.push(result)
  }
  return { added, problems }
}

async function readOne(file: File, prepareImage: PrepareImage): Promise<DraftAttachment | string> {
  if (file.size > MAX_FILE_BYTES) return `${file.name} is larger than 20 MB.`
  let data: Uint8Array<ArrayBuffer>
  try {
    data = new Uint8Array(await file.arrayBuffer())
  } catch {
    return `${file.name} can't be read. Folders can't be attached.`
  }
  const key = crypto.randomUUID()
  const type = imageType(data)
  if (!type) return { key, name: file.name, data, preview: null }
  if (file.size > MAX_IMAGE_BYTES) return `${file.name} is larger than 5 MB, the limit for images.`
  try {
    return { key, name: file.name, ...(await prepareImage(data, type)) }
  } catch {
    return `${file.name} can't be read as an image.`
  }
}
