import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { posix } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  KerberosService,
  kinitCommand,
  ticketExpiry,
  type SecretValues,
} from '../../../src/main/kerberos/KerberosService'
import type { ProcessMachine } from '../../../src/main/machines/Machine'

class FakeKinit extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false
  exitCode: number | null = null
  kill() {
    this.killed = true
    return true
  }
}

/** A workspace whose kinit exits with `code`, after printing `output`; it records what it was run with. */
class FakeMachine {
  readonly hostId = 'h1'
  readonly path = posix
  runs: { command: string; args: string[]; stdin: string }[] = []
  code = 0
  output = ''
  klist = ''

  spawn(command: string, args: string[]) {
    const child = new FakeKinit()
    const run = { command, args, stdin: '' }
    this.runs.push(run)
    child.stdin.on('data', (chunk: Buffer) => (run.stdin += chunk.toString()))
    child.stdin.on('finish', () => {
      child.stderr.write(this.output)
      setImmediate(() => child.emit('exit', this.code))
    })
    return child
  }

  exec() {
    return Promise.resolve(this.klist)
  }
}

class MapSettings {
  values = new Map<string, unknown>()
  get<T>(key: string) {
    return (this.values.has(key) ? this.values.get(key) : null) as T | null
  }
  set(key: string, value: unknown) {
    this.values.set(key, value)
  }
  delete(key: string) {
    this.values.delete(key)
  }
}

describe('KerberosService', () => {
  let machine: FakeMachine
  let settings: MapSettings
  let secrets: Map<string, unknown>
  let kerberos: KerberosService

  beforeEach(() => {
    machine = new FakeMachine()
    settings = new MapSettings()
    secrets = new Map()
    const secretValues: SecretValues = {
      get: <T>(key: string) => secrets.get(key) as T | undefined,
      set: (key, value) => void secrets.set(key, value),
      delete: (...keys) => keys.forEach((key) => secrets.delete(key)),
    }
    const onMachine = () => Promise.resolve(machine as unknown as ProcessMachine)
    kerberos = new KerberosService(settings, secretValues, onMachine, () => 1000)
  })

  it('gives kinit the password on stdin only, then keeps the principal and the password', async () => {
    machine.klist = [
      'Valid starting     Expires            Service principal',
      '12/16/26 09:00:00  12/16/26 19:00:00  krbtgt/EXAMPLE.COM@EXAMPLE.COM',
    ].join('\n')
    const status = await kerberos.setup('h1', ' me@EXAMPLE.COM ', 'hunter2')
    expect(machine.runs).toHaveLength(1)
    expect(machine.runs[0]!.stdin).toBe('hunter2\n')
    expect(JSON.stringify(machine.runs[0]!.args)).not.toContain('hunter2')
    expect(machine.runs[0]!.args).toContain('me@EXAMPLE.COM')
    expect(status).toEqual({
      principal: 'me@EXAMPLE.COM',
      hasPassword: true,
      renewedAt: 1000,
      expires: '12/16/26 19:00:00',
    })
    expect(secrets.get('kerberos.password.h1')).toBe('hunter2')
  })

  it('keeps nothing when Kerberos refuses the password, and never repeats it in the error', async () => {
    machine.code = 1
    machine.output = 'kinit: Password incorrect while getting initial credentials (hunter2)'
    const refused = kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2')
    await expect(refused).rejects.toThrow('Kerberos refused the password.')
    machine.output = 'kinit: something odd with hunter2'
    const error = await kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2').catch((reason: Error) => reason)
    expect(String(error)).not.toContain('hunter2')
    expect(secrets.size).toBe(0)
    expect(await kerberos.status('h1')).toMatchObject({ principal: null, hasPassword: false })
  })

  it('renews with what is stored, and asks for setup first', async () => {
    await expect(kerberos.renew('h1')).rejects.toThrow('Set up Kerberos')
    await kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2')
    await kerberos.renew('h1')
    expect(machine.runs.map((run) => run.stdin)).toEqual(['hunter2\n', 'hunter2\n'])
  })

  it('forgets the password and principal', async () => {
    await kerberos.setup('h1', 'me@EXAMPLE.COM', 'hunter2')
    kerberos.forget('h1')
    expect(secrets.size).toBe(0)
    expect(await kerberos.status('h1')).toEqual({ principal: null, hasPassword: false, renewedAt: null, expires: null })
  })
})

describe('kinitCommand', () => {
  it('passes the principal as an argument to a fixed script on a workspace, never inside it', () => {
    const [command, args] = kinitCommand({ hostId: 'h1' }, "me'; rm -rf ~;@X")
    expect(command).toBe('bash')
    expect(args[0]).toBe('-lc')
    expect(args[1]).not.toContain('rm -rf')
    expect(args.at(-1)).toBe("me'; rm -rf ~;@X")
  })
})

describe('ticketExpiry', () => {
  it("reads the ticket-granting ticket's end time from MIT and Heimdal klist", () => {
    const mit = [
      'Ticket cache: FILE:/tmp/krb5cc_1000',
      'Default principal: me@EXAMPLE.COM',
      '',
      'Valid starting       Expires              Service principal',
      '12/16/2026 09:00:00  12/16/2026 19:00:00  krbtgt/EXAMPLE.COM@EXAMPLE.COM',
      '\trenew until 12/23/2026 09:00:00',
    ].join('\n')
    const heimdal = [
      'Credentials cache: API:1',
      '        Principal: me@EXAMPLE.COM',
      '',
      '  Issued                Expires               Principal',
      'Dec 16 09:00:00 2026  Dec 16 19:00:00 2026  krbtgt/EXAMPLE.COM@EXAMPLE.COM',
    ].join('\n')
    expect(ticketExpiry(mit)).toBe('12/16/2026 19:00:00')
    expect(ticketExpiry(heimdal)).toBe('Dec 16 19:00:00 2026')
    expect(ticketExpiry('klist: No credentials cache found')).toBeNull()
  })
})
