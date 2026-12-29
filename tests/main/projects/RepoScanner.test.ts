import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalMachine } from '../../../src/main/machines/LocalMachine'
import { RepoScanner } from '../../../src/main/projects/RepoScanner'

describe('RepoScanner', () => {
  let root: string
  const scanner = new RepoScanner(new LocalMachine())

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'loom-scan-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('lists child folders that have a .git folder or file, sorted', async () => {
    mkdirSync(join(root, 'b', '.git'), { recursive: true })
    mkdirSync(join(root, 'a'))
    // A worktree or submodule has a .git file instead of a folder.
    writeFileSync(join(root, 'a', '.git'), 'gitdir: elsewhere')
    mkdirSync(join(root, 'plain'))
    mkdirSync(join(root, '.hidden', '.git'), { recursive: true })
    writeFileSync(join(root, 'notes.txt'), 'x')
    await expect(scanner.listRepos(root)).resolves.toEqual([join(root, 'a'), join(root, 'b')])
  })

  it('returns null for a missing root', async () => {
    await expect(scanner.listRepos(join(root, 'nope'))).resolves.toBeNull()
  })

  it('returns null when the root is a file', async () => {
    writeFileSync(join(root, 'file'), 'x')
    await expect(scanner.listRepos(join(root, 'file'))).resolves.toBeNull()
  })

  describe('folders that cannot be checked', () => {
    class FailingMachine extends LocalMachine {
      constructor(private readonly error: Error) {
        super()
      }
      override stat(file: string) {
        return file.includes('lost+found') ? Promise.reject(this.error) : super.stat(file)
      }
    }
    const scan = (error: Error) => {
      mkdirSync(join(root, 'app', '.git'), { recursive: true })
      mkdirSync(join(root, 'lost+found'))
      return new RepoScanner(new FailingMachine(error)).listRepos(root)
    }

    it('skips a private folder', async () => {
      await expect(scan(Object.assign(new Error('Permission denied'), { code: 3 }))).resolves.toEqual([join(root, 'app')])
    })

    it('fails when the connection is lost, so no repo seems gone', async () => {
      await expect(scan(new Error('Not connected'))).rejects.toThrow('Not connected')
    })
  })
})
