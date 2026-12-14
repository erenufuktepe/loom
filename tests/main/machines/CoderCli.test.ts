import { describe, expect, it, vi } from 'vitest'
import { CoderCli, explainCliFailure, parseWorkspaces } from '../../../src/main/machines/CoderCli'
import { CommandError } from '../../../src/main/platform/runCommand'

const listJson = JSON.stringify([
  {
    owner_name: 'alice',
    name: 'dev',
    latest_build: {
      status: 'running',
      resources: [{ agents: [{ name: 'main' }, { name: 'gpu' }] }, { agents: [] }, {}],
    },
  },
  { owner_name: 'alice', name: 'old', latest_build: { status: 'stopped', resources: [{ agents: [{ name: 'main' }] }] } },
  { owner_name: 'bob', name: 'odd', latest_build: { status: 'pending', resources: [] } },
])

describe('parseWorkspaces', () => {
  it('maps owner/name, status and agents', () => {
    expect(parseWorkspaces(listJson)).toEqual([
      { workspace: 'alice/dev', status: 'running', agents: ['main', 'gpu'] },
      { workspace: 'alice/old', status: 'stopped', agents: ['main'] },
      { workspace: 'bob/odd', status: 'other', agents: [] },
    ])
  })
})

function failing(message: string, missing = false) {
  return () => Promise.reject(new CommandError(message, missing ? null : 1, missing))
}

describe('CoderCli.status', () => {
  it('is ready with url and username', async () => {
    const run = vi.fn().mockResolvedValue(JSON.stringify([{ url: 'https://coder.example', username: 'alice' }]))
    const cli = new CoderCli(run)
    expect(await cli.status()).toEqual({ state: 'ready', url: 'https://coder.example', username: 'alice' })
    expect(run).toHaveBeenCalledWith(['whoami', '-o', 'json'])
  })

  it('maps a missing binary', async () => {
    expect(await new CoderCli(failing('x', true)).status()).toEqual({ state: 'missing' })
  })

  it.each(['You are not logged in', 'invalid session token', 'status 401'])('maps %s to logged-out', async (text) => {
    expect(await new CoderCli(failing(text)).status()).toEqual({ state: 'logged-out' })
  })

  it.each(['dial tcp: i/o timeout', 'no such host', 'connection refused', 'ECONNRESET'])(
    'maps %s to unreachable',
    async (text) => {
      expect(await new CoderCli(failing(text)).status()).toEqual({ state: 'unreachable', message: text })
    },
  )
})

describe('CoderCli other calls', () => {
  it('lists workspaces through coder list', async () => {
    const run = vi.fn().mockResolvedValue(listJson)
    expect(await new CoderCli(run).workspaces()).toHaveLength(3)
    expect(run).toHaveBeenCalledWith(['list', '-o', 'json'])
  })

  it('starts a workspace with --yes', async () => {
    const run = vi.fn().mockResolvedValue('')
    await new CoderCli(run).start('alice/dev')
    expect(run).toHaveBeenCalledWith(['start', 'alice/dev', '--yes'])
  })

  it('rethrows network failures with the VPN copy', async () => {
    await expect(new CoderCli(failing('dial tcp: timeout')).workspaces()).rejects.toThrow(
      "Can't reach Coder. Are you connected to the VPN? dial tcp: timeout",
    )
  })

  it('rethrows login failures with the login copy', async () => {
    await expect(new CoderCli(failing('not logged in')).start('a/b')).rejects.toThrow(
      'Run `coder login <your Coder URL>` in a terminal, then try again.',
    )
  })

  it('builds the stdio target with and without an agent', () => {
    const cli = new CoderCli(vi.fn())
    const host = { id: 'h', kind: 'coder' as const, workspace: 'alice/dev', agent: null, label: 'dev' }
    expect(cli.stdioTarget(host)).toBe('alice/dev')
    expect(cli.stdioTarget({ ...host, agent: 'gpu' })).toBe('alice/dev.gpu')
  })
})

describe('CoderCli binary', () => {
  it('runs commands with the binary it was given', async () => {
    await expect(new CoderCli(undefined, 'loom-test-no-such-coder').workspaces()).rejects.toThrow(
      'loom-test-no-such-coder is not installed or not on PATH',
    )
  })
})

describe('explainCliFailure', () => {
  it('maps network and login failures to the user copy and leaves others alone', () => {
    expect(explainCliFailure('dial tcp: timeout')).toBe("Can't reach Coder. Are you connected to the VPN? dial tcp: timeout")
    expect(explainCliFailure('not logged in')).toBe('Run `coder login <your Coder URL>` in a terminal, then try again.')
    expect(explainCliFailure('workspace agent is not connected')).toBe('workspace agent is not connected')
  })
})
