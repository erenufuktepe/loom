import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { configuredServers, parseAddress, parseRoute } from '../../../src/main/machines/sshConfig'

describe('parseAddress', () => {
  it('reads a name, a user and a port', () => {
    expect(parseAddress(' box ')).toEqual({ user: null, host: 'box', port: null })
    expect(parseAddress('ada@box.example.com:2222')).toEqual({ user: 'ada', host: 'box.example.com', port: 2222 })
    expect(parseAddress('ada@[fe80::1]:22')).toEqual({ user: 'ada', host: 'fe80::1', port: 22 })
  })

  it.each(['', '-oProxyCommand=x', 'ada@-x', 'box; rm', 'a b', 'box:0', 'box:70000', '$(x)', 'ada@'])('refuses %j', (text) => {
    expect(parseAddress(text)).toBeNull()
  })
})

describe('parseRoute', () => {
  it('reads what `ssh -G` says, with its tokens and home folder filled in', () => {
    const route = parseRoute(
      [
        'user ada',
        'hostname 10.0.0.5',
        'port 2222',
        'identitiesonly yes',
        'identityfile ~/.ssh/id_%r',
        'identityfile /keys/box',
        'proxyjump gate',
        'proxycommand none',
        'userknownhostsfile /home/ada/.ssh/known_hosts2',
      ].join('\r\n'),
      '/home/ada',
    )
    expect(route).toMatchObject({ hostname: '10.0.0.5', port: 2222, user: 'ada', identitiesOnly: true, proxyJump: 'gate', proxyCommand: null })
    expect(route.identityFiles).toEqual([join('/home/ada', '.ssh/id_ada'), '/keys/box'])
    expect(route.knownHostsFiles).toEqual([join('/home/ada', '.ssh', 'known_hosts'), '/home/ada/.ssh/known_hosts2'])
  })
})

describe('configuredServers', () => {
  let folder: string
  beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), 'loom-config-'))))
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('lists named hosts, those of included files too, and no patterns', () => {
    writeFileSync(join(folder, 'more.conf'), 'Host gamma\n')
    const file = join(folder, 'config')
    writeFileSync(file, `Host alpha beta # two\n  HostName 10.0.0.1\nHost *.example.com !x\nhost=alpha\nInclude ${folder}/*.conf\nHost *\n`)
    expect(configuredServers(file)).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('is empty without a config', () => {
    expect(configuredServers(join(folder, 'none'))).toEqual([])
  })
})
