import { existsSync, rmSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { CoderStatus, CoderWorkspace } from '../../shared/models'
import { CoderCli } from './CoderCli'
import { LocalMachine } from './LocalMachine'
import { machineTools, type MachineTools } from './MachineRegistry'

/**
 * This computer with `home` as its home folder, standing in for a workspace. A workspace is Linux, so the mkdir and rm
 * Loom runs there are played here: Windows has neither, and Git's mkdir can't set a mode there.
 */
export class FolderMachine extends LocalMachine {
  constructor(private readonly home: string) {
    super()
  }

  override homeDir(): Promise<string> {
    return Promise.resolve(this.home)
  }

  override async exec(command: string, args: string[], cwd?: string): Promise<string> {
    if (command === 'mkdir') await mkdir(args.at(-1)!, { recursive: true, mode: 0o700 })
    else if (command === 'rm') {
      const paths = args.slice(args.indexOf('--') + 1)
      await Promise.all(paths.map((path) => rm(path, { recursive: true, force: true })))
    } else return super.exec(command, args, cwd)
    return ''
  }
}

/** A Coder CLI that is logged in and has one workspace, without running `coder`; it is stopped while `stoppedFlag` exists. */
class FakeCoderCli extends CoderCli {
  constructor(private readonly stoppedFlag: string) {
    super(() => Promise.reject(new Error('The fake Coder has no CLI.')))
  }

  override status(): Promise<CoderStatus> {
    return Promise.resolve({ state: 'ready', url: 'https://coder.example.invalid', username: 'test' })
  }

  override workspaces(): Promise<CoderWorkspace[]> {
    const status = existsSync(this.stoppedFlag) ? 'stopped' : 'running'
    return Promise.resolve([{ workspace: 'test/fake', status, agents: [] }])
  }

  override start(): Promise<void> {
    rmSync(this.stoppedFlag, { force: true })
    return Promise.resolve()
  }
}

/**
 * Development only (`LOOM_FAKE_CODER_ROOT`): a made-up workspace `test/fake` whose files are the local folder
 * `root`, so the workspace UI can be driven without Coder. Creating `<root>/.loom/fake-stopped` makes it report
 * stopped (seen on the next connection); Start deletes the file.
 */
export function fakeCoder(root: string): { cli: CoderCli; connectTools: () => Promise<MachineTools> } {
  const tools = machineTools(new FolderMachine(root), join(root, '.loom', 'worktrees'))
  return { cli: new FakeCoderCli(join(root, '.loom', 'fake-stopped')), connectTools: () => Promise.resolve(tools) }
}
