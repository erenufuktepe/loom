import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileConflictError, FileService } from '../../../src/main/files/FileService'
import { Git } from '../../../src/main/git/Git'
import { LocalMachine } from '../../../src/main/machines/LocalMachine'
import { tempRepo } from '../../fixtures'

const machine = new LocalMachine()

describe('FileService', () => {
  const cleanups: (() => void)[] = []
  afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))
  const service = new FileService(machine, new Git(machine), { maxBytes: 64, maxFiles: 3 })

  const repo = (files: Record<string, string>) => {
    const created = tempRepo(files)
    cleanups.push(created.cleanup)
    return created
  }
  const folder = () => {
    const path = realpathSync(mkdtempSync(join(tmpdir(), 'loom-files-')))
    cleanups.push(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }))
    return path
  }

  describe('list', () => {
    it('lists a repository the way git sees it: tracked and new files, not ignored or deleted ones', async () => {
      const { path, git } = repo({ '.gitignore': 'dist/\n', 'src/a.ts': 'a', 'old.txt': 'x' })
      mkdirSync(join(path, 'dist'))
      writeFileSync(join(path, 'dist/out.js'), 'built')
      writeFileSync(join(path, 'new.ts'), 'new')
      git('rm', '-q', 'old.txt')
      await expect(service.list(path)).resolves.toEqual({ files: ['.gitignore', 'new.ts', 'src/a.ts'], truncated: false })
    })

    it('walks a plain folder, skipping .git and node_modules', async () => {
      const path = folder()
      mkdirSync(join(path, 'node_modules/x'), { recursive: true })
      writeFileSync(join(path, 'node_modules/x/i.js'), '')
      mkdirSync(join(path, 'lib'))
      writeFileSync(join(path, 'lib/b.py'), '')
      writeFileSync(join(path, 'a.md'), '')
      await expect(service.list(path)).resolves.toEqual({ files: ['a.md', 'lib/b.py'], truncated: false })
    })

    it('stops at the file limit and says so', async () => {
      const { path } = repo({ 'a': '', 'b': '', 'c': '', 'd': '' })
      await expect(service.list(path)).resolves.toEqual({ files: ['a', 'b', 'c'], truncated: true })
    })
  })

  describe('read', () => {
    it('reads text with its modified time', async () => {
      const path = folder()
      writeFileSync(join(path, 'a.ts'), 'const a = 1\n')
      await expect(service.read(path, 'a.ts')).resolves.toEqual({
        kind: 'text',
        text: 'const a = 1\n',
        mtimeMs: statSync(join(path, 'a.ts')).mtimeMs,
      })
    })

    it('does not open binary or large files as text', async () => {
      const path = folder()
      writeFileSync(join(path, 'img.png'), Buffer.from([0x89, 0x50, 0x00, 0x47]))
      writeFileSync(join(path, 'big.txt'), 'x'.repeat(65))
      await expect(service.read(path, 'img.png')).resolves.toEqual({ kind: 'binary' })
      await expect(service.read(path, 'big.txt')).resolves.toEqual({ kind: 'too-large', size: 65 })
    })

    it('refuses paths outside the folder', async () => {
      const path = folder()
      await expect(service.read(path, '../secret.txt')).rejects.toThrow('outside')
      await expect(service.read(path, join(tmpdir(), 'x.txt'))).rejects.toThrow('outside')
    })
  })

  describe('write', () => {
    it('saves when the file is as it was read, and returns the new modified time', async () => {
      const path = folder()
      writeFileSync(join(path, 'a.ts'), 'old')
      const read = await service.read(path, 'a.ts')
      if (read.kind !== 'text') throw new Error('expected text')
      const saved = await service.write(path, 'a.ts', 'new', read.mtimeMs)
      expect(readFileSync(join(path, 'a.ts'), 'utf8')).toBe('new')
      expect(saved.mtimeMs).toBe(statSync(join(path, 'a.ts')).mtimeMs)
    })

    it('refuses to overwrite a file that changed on disk since it was read', async () => {
      const path = folder()
      writeFileSync(join(path, 'a.ts'), 'old')
      const read = await service.read(path, 'a.ts')
      if (read.kind !== 'text') throw new Error('expected text')
      writeFileSync(join(path, 'a.ts'), 'changed by Claude')
      utimesSync(join(path, 'a.ts'), new Date(), new Date(read.mtimeMs + 5000))
      await expect(service.write(path, 'a.ts', 'mine', read.mtimeMs)).rejects.toBeInstanceOf(FileConflictError)
      expect(readFileSync(join(path, 'a.ts'), 'utf8')).toBe('changed by Claude')
    })

    it('refuses to save when the file changes size between the check and the write', async () => {
      const path = folder()
      writeFileSync(join(path, 'a.ts'), 'old')
      const read = await service.read(path, 'a.ts')
      if (read.kind !== 'text') throw new Error('expected text')
      // Claude's edit lands in the same clock tick as the check: same modified time, other size.
      let stats = 0
      class RacingMachine extends LocalMachine {
        override async stat(file: string) {
          const info = await super.stat(file)
          return info && ++stats === 2 ? { ...info, size: info.size + 14 } : info
        }
      }
      const racing = new RacingMachine()
      const files = new FileService(racing, new Git(racing))
      await expect(files.write(path, 'a.ts', 'mine', read.mtimeMs)).rejects.toBeInstanceOf(FileConflictError)
      expect(readFileSync(join(path, 'a.ts'), 'utf8')).toBe('old')
    })

    it('fails rather than make up a modified time when the saved file cannot be read back', async () => {
      const path = folder()
      writeFileSync(join(path, 'a.ts'), 'old')
      // Stats the file as it was read, then loses sight of it once saved.
      class VanishingMachine extends LocalMachine {
        override stat(file: string) {
          return readFileSync(file, 'utf8') === 'old' ? super.stat(file) : Promise.resolve(null)
        }
      }
      const vanishing = new VanishingMachine()
      const files = new FileService(vanishing, new Git(vanishing))
      const read = await files.read(path, 'a.ts')
      if (read.kind !== 'text') throw new Error('expected text')
      await expect(files.write(path, 'a.ts', 'new', read.mtimeMs)).rejects.toThrow("Couldn't read a.ts back")
    })

    it('refuses paths outside the folder', async () => {
      const path = folder()
      await expect(service.write(path, '../x.txt', 'x', 0)).rejects.toThrow('outside')
    })
  })

  describe('line endings and encoding', () => {
    const files = new FileService(machine, new Git(machine))
    const save = async (before: string | Buffer, text: string) => {
      const path = folder()
      writeFileSync(join(path, 'a.txt'), before)
      await files.write(path, 'a.txt', text, statSync(join(path, 'a.txt')).mtimeMs)
      return readFileSync(join(path, 'a.txt'), 'utf8')
    }

    it('keeps Windows line endings, which the editor hands back as plain ones', async () => {
      await expect(save('one\r\ntwo\r\n', 'one\n2\nthree\n')).resolves.toBe('one\r\n2\r\nthree\r\n')
      await expect(save('one\r\ntwo\r\n', 'one\r\n2\r\n')).resolves.toBe('one\r\n2\r\n')
    })

    it('leaves plain line endings alone', async () => {
      await expect(save('one\ntwo\n', 'one\n2\n')).resolves.toBe('one\n2\n')
    })

    it('refuses to save over text in another encoding', async () => {
      const latin1 = Buffer.from('caf\u00e9\n', 'latin1')
      const path = folder()
      writeFileSync(join(path, 'a.txt'), latin1)
      const { mtimeMs } = statSync(join(path, 'a.txt'))
      await expect(files.write(path, 'a.txt', 'caf\ufffd!\n', mtimeMs)).rejects.toThrow("isn't UTF-8")
      expect(readFileSync(join(path, 'a.txt'))).toEqual(latin1)
    })
  })

  describe('links', () => {
    it('neither reads nor saves through a link that leaves the folder', async () => {
      const outside = folder()
      writeFileSync(join(outside, 'secret.txt'), 'secret')
      const path = folder()
      // A junction needs no rights on Windows; elsewhere it is a plain symlink.
      symlinkSync(outside, join(path, 'link'), 'junction')
      await expect(service.read(path, 'link/secret.txt')).rejects.toThrow('outside')
      const { mtimeMs } = statSync(join(outside, 'secret.txt'))
      await expect(service.write(path, 'link/secret.txt', 'x', mtimeMs)).rejects.toThrow('outside')
      expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
    })

    it('follows links that stay inside, also when the folder itself is reached through one', async () => {
      const path = folder()
      mkdirSync(join(path, 'real'))
      writeFileSync(join(path, 'real', 'a.txt'), 'a')
      symlinkSync(join(path, 'real'), join(path, 'link'), 'junction')
      await expect(service.read(path, 'link/a.txt')).resolves.toMatchObject({ kind: 'text', text: 'a' })
      await expect(service.read(join(path, 'link'), 'a.txt')).resolves.toMatchObject({ kind: 'text', text: 'a' })
    })
  })

  it('opens names that only start with two dots', async () => {
    const path = folder()
    writeFileSync(join(path, '..notes'), 'a')
    await expect(service.read(path, '..notes')).resolves.toMatchObject({ kind: 'text', text: 'a' })
  })

  it('leaves out a repository inside the repository, and shows a folder as binary', async () => {
    const { path, git } = repo({ 'a.txt': 'a' })
    git('init', '-q', 'nested')
    await expect(service.list(path)).resolves.toEqual({ files: ['a.txt'], truncated: false })
    await expect(service.read(path, 'nested')).resolves.toEqual({ kind: 'binary' })
  })

  it('lists a plain folder without the private folders in it, but not after a lost connection', async () => {
    const path = folder()
    mkdirSync(join(path, 'private'))
    writeFileSync(join(path, 'a.txt'), '')
    const walking = (error: Error) => {
      class PrivateMachine extends LocalMachine {
        override readdir(dir: string) {
          return dir.endsWith('private') ? Promise.reject(error) : super.readdir(dir)
        }
      }
      const some = new PrivateMachine()
      return new FileService(some, new Git(some)).list(path)
    }
    await expect(walking(Object.assign(new Error('denied'), { code: 'EACCES' }))).resolves.toMatchObject({ files: ['a.txt'] })
    await expect(walking(new Error('Not connected'))).rejects.toThrow('Not connected')
  })
})
