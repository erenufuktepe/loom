import { describe, expect, it } from 'vitest'
import { imageType, MAX_FILE_BYTES, MAX_IMAGE_BYTES } from '@shared/attachments'
import { pastesFiles, readAttachments, type PrepareImage } from '../../src/renderer/src/state/attachments'

const PNG = [0x89, 0x50, 0x4e, 0x47]
const prepare: PrepareImage = (data) => Promise.resolve({ data, preview: 'data:image/png;base64,x' })

describe('imageType', () => {
  it('knows the four formats Claude sees', () => {
    expect(imageType(new Uint8Array(PNG))).toBe('image/png')
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(imageType(Buffer.from('GIF89a'))).toBe('image/gif')
    expect(imageType(Buffer.from('RIFF1234WEBPVP8 '))).toBe('image/webp')
    expect(imageType(Buffer.from('%PDF-1.7'))).toBeNull()
    expect(imageType(new Uint8Array())).toBeNull()
  })
})

describe('pastesFiles', () => {
  it('takes screenshots, copied files and browser images, but the text of an office selection', () => {
    expect(pastesFiles({ types: ['Files'], fileCount: 1 })).toBe(true)
    expect(pastesFiles({ types: ['text/plain', 'Files'], fileCount: 1 })).toBe(true)
    expect(pastesFiles({ types: ['text/html', 'Files'], fileCount: 1 })).toBe(true)
    expect(pastesFiles({ types: ['text/plain', 'text/html', 'Files'], fileCount: 1 })).toBe(false)
    expect(pastesFiles({ types: ['text/plain'], fileCount: 0 })).toBe(false)
  })
})

describe('readAttachments', () => {
  it('reads images with a preview and other files without', async () => {
    const files = [new File([new Uint8Array(PNG)], 'a.png'), new File(['log'], 'b.log')]
    const { added, problems } = await readAttachments(files, 0, prepare)
    expect(problems).toEqual([])
    expect(added.map((file) => [file.name, file.preview !== null])).toEqual([['a.png', true], ['b.log', false]])
  })

  it('stops at ten files per message', async () => {
    const files = [new File(['1'], '1'), new File(['2'], '2')]
    const { added, problems } = await readAttachments(files, 9, prepare)
    expect(added.map((file) => file.name)).toEqual(['1'])
    expect(problems).toEqual(['A message can have up to 10 files.'])
  })

  it('says which files are too large or unreadable, and keeps the rest', async () => {
    const bigImage = new Uint8Array(MAX_IMAGE_BYTES + 1)
    bigImage.set(PNG)
    const folder = new File([], 'src')
    folder.arrayBuffer = () => Promise.reject(new Error('NotFoundError'))
    const files = [
      new File([bigImage], 'big.png'),
      new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'big.bin'),
      folder,
      new File(['ok'], 'ok.txt'),
    ]
    const { added, problems } = await readAttachments(files, 0, prepare)
    expect(added.map((file) => file.name)).toEqual(['ok.txt'])
    expect(problems).toHaveLength(3)
  })

  it('refuses an image that cannot be decoded', async () => {
    const broken: PrepareImage = () => Promise.reject(new Error('decode'))
    const { added, problems } = await readAttachments([new File([new Uint8Array(PNG)], 'a.png')], 0, broken)
    expect(added).toEqual([])
    expect(problems).toEqual(["a.png can't be read as an image."])
  })
})
