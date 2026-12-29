import { describe, expect, it } from 'vitest'
import { fingerprintOf, judgeKey, keyAlgorithms, parseKnownKeys } from '../../../src/main/machines/hostKeys'

const key = (type: string, body: string) => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(type.length)
  return Buffer.concat([length, Buffer.from(type), Buffer.from(body)])
}
const mine = key('ssh-ed25519', 'mine')
const other = key('ssh-ed25519', 'other')
const rsa = key('ssh-rsa', 'rsa')
const line = (of: Buffer, type = 'ssh-ed25519') => `box ${type} ${of.toString('base64')}`

describe('judgeKey', () => {
  it('trusts a key in known_hosts or one trusted in Loom', () => {
    expect(judgeKey(mine, parseKnownKeys(`# Host box found: line 1\n${line(mine)}`), null)).toBe('trusted')
    expect(judgeKey(mine, [], fingerprintOf(mine))).toBe('trusted')
  })

  it('tells a new server from one whose key changed', () => {
    expect(judgeKey(mine, [], null)).toBe('unknown')
    expect(judgeKey(mine, [], fingerprintOf(other))).toBe('changed')
    expect(judgeKey(mine, parseKnownKeys(line(rsa, 'ssh-rsa')), null)).toBe('unknown')
  })

  it("lets known_hosts win over Loom's trust, and a revoked key never in", () => {
    expect(judgeKey(mine, parseKnownKeys(line(other)), fingerprintOf(mine))).toBe('changed-known')
    expect(judgeKey(mine, parseKnownKeys(`${line(mine)}\n@revoked ${line(mine)}`), fingerprintOf(mine))).toBe('revoked')
  })
})

describe('keyAlgorithms', () => {
  it('asks for the known key types first', () => {
    expect(keyAlgorithms(parseKnownKeys(line(rsa, 'ssh-rsa')), null).slice(0, 2)).toEqual(['rsa-sha2-512', 'rsa-sha2-256'])
    expect(keyAlgorithms([], 'ecdsa-sha2-nistp256 SHA256:x')[0]).toBe('ecdsa-sha2-nistp256')
    expect(keyAlgorithms([], null)[0]).toBe('ssh-ed25519')
  })
})
