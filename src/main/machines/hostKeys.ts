import { createHash } from 'node:crypto'

/** A server's identity as known_hosts lists it. */
export interface KnownKey {
  type: string
  /** The key itself, base64. */
  key: string
  revoked: boolean
}

/** Reads what `ssh-keygen -F` found; certificate authorities are skipped, since Loom doesn't check certificates. */
export function parseKnownKeys(output: string): KnownKey[] {
  return output.split(/\r?\n/).flatMap((line) => {
    if (!line.trim() || line.startsWith('#')) return []
    const parts = line.trim().split(/\s+/)
    const marker = parts[0]!.startsWith('@') ? parts.shift() : null
    const [, type, key] = parts
    return type && key && marker !== '@cert-authority' ? [{ type, key, revoked: marker === '@revoked' }] : []
  })
}

/** `ssh-ed25519 SHA256:…`: the fingerprint ssh and ssh-keygen show, with the key's type. */
export function fingerprintOf(key: Buffer): string {
  return `${keyType(key)} SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
}

function keyType(key: Buffer): string {
  return key.subarray(4, 4 + key.readUInt32BE(0)).toString('ascii')
}

/**
 * `changed-known`: known_hosts has another key of this type for the server; `changed`: Loom trusted another one before.
 * Either can mean someone is in between, so neither ever connects by itself.
 */
export type KeyVerdict = 'trusted' | 'unknown' | 'changed' | 'changed-known' | 'revoked'

export function judgeKey(key: Buffer, known: KnownKey[], trusted: string | null): KeyVerdict {
  const listed = known.filter((entry) => entry.key === key.toString('base64'))
  if (listed.some((entry) => entry.revoked)) return 'revoked'
  if (listed.length > 0) return 'trusted'
  if (known.some((entry) => !entry.revoked && entry.type === keyType(key))) return 'changed-known'
  if (trusted === null) return 'unknown'
  return trusted === fingerprintOf(key) ? 'trusted' : 'changed'
}

const ALGORITHMS = [
  'ssh-ed25519',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'rsa-sha2-512',
  'rsa-sha2-256',
]

/** The key types to ask a server for, ones already known first, so a known server isn't met by another of its keys. */
export function keyAlgorithms(known: KnownKey[], trusted: string | null): string[] {
  const types = new Set([...known.filter((entry) => !entry.revoked).map((entry) => entry.type), trusted?.split(' ')[0]])
  const isKnown = (algorithm: string) => types.has(algorithm.startsWith('rsa-') ? 'ssh-rsa' : algorithm)
  return [...ALGORITHMS.filter(isKnown), ...ALGORITHMS.filter((algorithm) => !isKnown(algorithm))]
}
