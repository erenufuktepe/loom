import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { access, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  imageType,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  MAX_SENT_IMAGE_BYTES,
  type Attachment,
  type AttachmentInput,
  type ImageType,
} from '@shared/attachments'
import type { Machine } from '../machines/Machine'

/** An image as it goes to Claude. */
export interface OutgoingImage {
  mediaType: ImageType
  /** Base64. */
  data: string
}

export interface SavedAttachments {
  /** What the conversation keeps. */
  attachments: Attachment[]
  images: OutgoingImage[]
  /** Where the other files are on the job's machine. */
  paths: string[]
}

const ID = /^[0-9a-f]{8}-[^\\/]+$/

/**
 * The files sent with a job's messages, one folder per job outside any repo. Images stay on this computer (for the
 * conversation; Claude gets them in the message). Other files go to the job's machine: here, or
 * `~/.loom/attachments/<jobId>` on another machine.
 */
export class AttachmentStore {
  constructor(private readonly root: string) {}

  /** The job's folder on this computer, created if needed. */
  localFolder(jobId: string): string {
    const folder = join(this.root, jobId)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    return folder
  }

  /** The job's folder on another machine, created if needed. */
  async remoteFolder(machine: Machine, jobId: string): Promise<string> {
    const folder = await remotePath(machine, jobId)
    await machine.exec('mkdir', ['-p', '-m', '700', folder])
    return folder
  }

  /** Checks every file before writing any, and keeps none when one can't be written. `remote` is the job's workspace, or null on this computer. */
  async save(jobId: string, inputs: AttachmentInput[], remote: Machine | null): Promise<SavedAttachments> {
    if (inputs.length > MAX_ATTACHMENTS) throw new Error(`A message can have up to ${MAX_ATTACHMENTS} files`)
    const files = inputs.map((input) => ({ name: input.name, data: Buffer.from(input.data), type: imageType(input.data) }))
    for (const { name, data, type } of files) {
      if (data.length > (type ? MAX_SENT_IMAGE_BYTES : MAX_FILE_BYTES)) throw new Error(`${name} is too large`)
    }
    const saved: SavedAttachments = { attachments: [], images: [], paths: [] }
    const local = this.localFolder(jobId)
    const remoteFolder = remote && files.some((file) => !file.type) ? await this.remoteFolder(remote, jobId) : null
    // Noted before each write: one that fails can leave part of a file.
    const localFiles: string[] = []
    try {
      for (const { name, data, type } of files) {
        const id = `${randomUUID().slice(0, 8)}-${safeName(name)}`
        if (!type && remote && remoteFolder) {
          const path = remote.path.join(remoteFolder, id)
          saved.paths.push(path)
          await remote.writeFile(path, data)
        } else {
          const path = join(local, id)
          localFiles.push(path)
          await writeFile(path, data, { mode: 0o600 })
          if (type) saved.images.push({ mediaType: type, data: data.toString('base64') })
          else saved.paths.push(path)
        }
        saved.attachments.push({ id, name, kind: type ? 'image' : 'file', size: data.length })
      }
    } catch (error) {
      await Promise.all(localFiles.map((path) => rm(path, { force: true }).catch(() => undefined)))
      if (remote && saved.paths.length > 0) await remote.exec('rm', ['-f', '--', ...saved.paths]).catch(() => undefined)
      throw error
    }
    return saved
  }

  /** Files sent before, ready to send again; rejects when one is gone. `remote` as in `save`. */
  async load(jobId: string, sent: Attachment[], remote: Machine | null): Promise<SavedAttachments> {
    const saved: SavedAttachments = { attachments: sent, images: [], paths: [] }
    const remoteFolder = remote && sent.some((file) => file.kind === 'file') ? await remotePath(remote, jobId) : null
    for (const { id, name, kind } of sent) {
      const local = join(this.root, jobId, id)
      try {
        if (kind === 'image') {
          const data = await readFile(local)
          const mediaType = imageType(data)
          if (!mediaType) throw new Error('Not an image')
          saved.images.push({ mediaType, data: data.toString('base64') })
        } else if (remote && remoteFolder) {
          const path = remote.path.join(remoteFolder, id)
          if (!(await remote.stat(path))) throw new Error('Not there')
          saved.paths.push(path)
        } else {
          await access(local)
          saved.paths.push(local)
        }
      } catch (error) {
        throw new Error(`Couldn't send it again: ${name} can't be read any more`, { cause: error })
      }
    }
    return saved
  }

  /** A sent image as a data URL; null when it's gone. */
  async image(jobId: string, id: string): Promise<string | null> {
    if (!ID.test(id)) return null
    try {
      const data = await readFile(join(this.root, jobId, id))
      const type = imageType(data)
      return type && `data:${type};base64,${data.toString('base64')}`
    } catch {
      return null
    }
  }

  async remove(jobId: string, remote: Machine | null): Promise<void> {
    await rm(join(this.root, jobId), { recursive: true, force: true })
    if (remote) await remote.exec('rm', ['-rf', '--', await remotePath(remote, jobId)])
  }
}

/** The message Claude gets: the text, then where the attached files are. */
export function withPaths(text: string, paths: string[]): string {
  if (paths.length === 0) return text
  const list = `Attached files:\n${paths.map((path) => `- ${path}`).join('\n')}`
  return text ? `${text}\n\n${list}` : list
}

async function remotePath(machine: Machine, jobId: string): Promise<string> {
  return machine.path.join(await machine.homeDir(), '.loom', 'attachments', jobId)
}

/** The name without separators, control characters or anything Windows refuses; its end (the extension) is kept. */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').slice(-100) || 'file'
}
