import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SecretStore } from '../../../src/main/settings/SecretStore'
import { xorEncryptor } from '../../fixtures'

describe('SecretStore', () => {
  const dir = mkdtempSync(join(tmpdir(), 'loom-secrets-'))
  const file = join(dir, 'secrets.bin')
  afterEach(() => rmSync(file, { force: true }))

  it('round-trips values through the encryptor without plain text on disk', async () => {
    const store = await SecretStore.open(file, xorEncryptor())
    store.set('tokens', { access_token: 'abc' })
    await store.flush()
    expect((await SecretStore.open(file, xorEncryptor())).get('tokens')).toEqual({ access_token: 'abc' })
    expect(readFileSync(file).toString()).not.toContain('abc')
  })

  it('reads the latest value right away and writes changes in order', async () => {
    const store = await SecretStore.open(file, xorEncryptor())
    store.set('a', 1)
    store.set('a', 2)
    store.set('b', 3)
    store.delete('b')
    expect(store.get('a')).toBe(2)
    await store.flush()
    const reopened = await SecretStore.open(file, xorEncryptor())
    expect([reopened.get('a'), reopened.get('b')]).toEqual([2, undefined])
  })

  it('replaces the file whole, and says while a change is on its way', async () => {
    const store = await SecretStore.open(file, xorEncryptor())
    expect(store.saving).toBe(false)
    store.set('a', 1)
    expect(store.saving).toBe(true)
    await store.flush()
    expect(store.saving).toBe(false)
    expect(readdirSync(dir)).toEqual(['secrets.bin'])
  })

  it('treats an unreadable file as empty', async () => {
    writeFileSync(file, 'garbage{')
    expect((await SecretStore.open(file, xorEncryptor())).get('a')).toBeUndefined()
  })

  it('re-encrypts when the OS key changed', async () => {
    const store = await SecretStore.open(file, xorEncryptor())
    store.set('a', 1)
    await store.flush()
    const rotated = xorEncryptor({ shouldReEncrypt: true })
    await (await SecretStore.open(file, rotated)).flush()
    expect(rotated.encrypted).toBe(1)
  })

  it('refuses to store without OS encryption', async () => {
    const store = await SecretStore.open(file, xorEncryptor({ available: false }))
    expect(() => store.set('a', 1)).toThrow('secure storage')
  })
})
