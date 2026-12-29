import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_ATTACHMENTS, MAX_SENT_IMAGE_BYTES } from '@shared/attachments'
import { AttachmentStore, withPaths } from '../../../src/main/jobs/AttachmentStore'

const png = (size = 8) => {
  const data = new Uint8Array(size)
  data.set([0x89, 0x50, 0x4e, 0x47])
  return data
}

describe('AttachmentStore', () => {
  let root: string
  let store: AttachmentStore

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'loom-attachments-'))
    store = new AttachmentStore(root)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('tells images from other files by content, not by name', async () => {
    const saved = await store.save('j', [{ name: 'a.txt', data: png() }, { name: 'b.png', data: Buffer.from('text') }], null)
    expect(saved.attachments.map((file) => file.kind)).toEqual(['image', 'file'])
    expect(saved.images).toHaveLength(1)
    expect(saved.paths).toEqual([join(root, 'j', saved.attachments[1]!.id)])
    expect(readFileSync(saved.paths[0]!, 'utf8')).toBe('text')
  })

  it('keeps a hostile name inside the folder and on one line, and two files with one name apart', async () => {
    const data = Buffer.from('x')
    const saved = await store.save('j', [{ name: '../../up\nx.sh', data }, { name: '../../up\nx.sh', data }], null)
    expect(readdirSync(root)).toEqual(['j'])
    expect(readdirSync(join(root, 'j'))).toHaveLength(2)
    expect(saved.paths[0]).toMatch(/[0-9a-f]{8}-\.\._\.\._up_x\.sh$/)
  })

  it('writes nothing when any file is refused', async () => {
    const good = { name: 'ok.txt', data: Buffer.from('x') }
    await expect(store.save('j', [good, { name: 'big.png', data: png(MAX_SENT_IMAGE_BYTES + 1) }], null)).rejects.toThrow('big.png')
    await expect(store.save('j', Array.from({ length: MAX_ATTACHMENTS + 1 }, () => good), null)).rejects.toThrow('up to 10')
    expect(readdirSync(root)).toEqual([])
  })

  it('reads back only images it stored', async () => {
    const saved = await store.save('j', [{ name: 'a.png', data: png() }], null)
    expect(await store.image('j', saved.attachments[0]!.id)).toMatch(/^data:image\/png;base64,/)
    expect(await store.image('j', '../secret')).toBeNull()
    expect(await store.image('j', '00000000-gone.png')).toBeNull()
  })
})

describe('withPaths', () => {
  it('lists the files after the text', () => {
    expect(withPaths('hi', [])).toBe('hi')
    expect(withPaths('hi', ['/a'])).toBe('hi\n\nAttached files:\n- /a')
    expect(withPaths('', ['/a'])).toBe('Attached files:\n- /a')
  })
})
