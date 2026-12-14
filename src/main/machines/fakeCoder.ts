import { join } from 'node:path'
import type { CoderStatus, CoderWorkspace } from '../../shared/models'
import { CoderCli } from './CoderCli'
import { LocalMachine } from './LocalMachine'
import { machineTools, type MachineTools } from './MachineRegistry'

/** This computer with `home` as its home folder. */
class FolderMachine extends LocalMachine {
  constructor(private readonly home: string) {
    super()
  }

  override homeDir(): Promise<string> {
    return Promise.resolve(this.home)
  }
}

/** A Coder CLI that is logged in and has one running workspace, without running `coder`. */
class FakeCoderCli extends CoderCli {
  constructor() {
    super(() => Promise.reject(new Error('The fake Coder has no CLI.')))
  }

  override status(): Promise<CoderStatus> {
    return Promise.resolve({ state: 'ready', url: 'https://coder.example.invalid', username: 'test' })
  }

  override workspaces(): Promise<CoderWorkspace[]> {
    return Promise.resolve([{ workspace: 'test/fake', status: 'running', agents: [] }])
  }

  override start(): Promise<void> {
    return Promise.resolve()
  }
}

/**
 * Development only (`LOOM_FAKE_CODER_ROOT`): a made-up workspace `test/fake` whose files are the local folder
 * `root`, so the workspace UI can be driven without Coder.
 */
export function fakeCoder(root: string): { cli: CoderCli; connectTools: () => Promise<MachineTools> } {
  const tools = machineTools(new FolderMachine(root), join(root, '.loom', 'worktrees'))
  return { cli: new FakeCoderCli(), connectTools: () => Promise.resolve(tools) }
}
