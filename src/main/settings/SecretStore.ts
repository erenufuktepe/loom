import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Electron's safeStorage in production (Keychain / DPAPI); a fake in tests. */
export interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plain: string): Promise<Buffer>
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
}

/**
 * Secrets (OAuth tokens) as one encrypted JSON file. Loaded once, then read from
 * memory; every change is written back in order. Refuses to store anything when
 * the OS offers no encryption, rather than leaving tokens in plain text.
 */
export class SecretStore {
  private writing: Promise<void> = Promise.resolve()

  private constructor(
    private readonly file: string,
    private readonly encryptor: Encryptor,
    private readonly available: boolean,
    private values: Record<string, unknown>,
  ) {}

  static async open(file: string, encryptor: Encryptor): Promise<SecretStore> {
    const available = await encryptor.isAsyncEncryptionAvailable()
    let values: Record<string, unknown> = {}
    let reEncrypt = false
    if (available && existsSync(file)) {
      try {
        const { result, shouldReEncrypt } = await encryptor.decryptStringAsync(readFileSync(file))
        values = JSON.parse(result) as Record<string, unknown>
        reEncrypt = shouldReEncrypt
      } catch {
        // Unreadable (e.g. encrypted under another OS user): start over and sign in again.
      }
    }
    const store = new SecretStore(file, encryptor, available, values)
    if (reEncrypt) store.persist()
    return store
  }

  get<T>(key: string): T | undefined {
    return this.values[key] as T | undefined
  }

  set(key: string, value: unknown): void {
    if (!this.available) throw new Error('This system offers no secure storage for sign-in tokens')
    this.values = { ...this.values, [key]: value }
    this.persist()
  }

  delete(...keys: string[]): void {
    const next = { ...this.values }
    for (const key of keys) delete next[key]
    this.values = next
    if (this.available) this.persist()
  }

  clear(): void {
    this.values = {}
    rmSync(this.file, { force: true })
  }

  /** Resolves once every change so far is on disk. */
  flush(): Promise<void> {
    return this.writing
  }

  private persist(): void {
    const snapshot = JSON.stringify(this.values)
    this.writing = this.writing
      .then(async () => {
        mkdirSync(dirname(this.file), { recursive: true })
        await writeFile(this.file, await this.encryptor.encryptStringAsync(snapshot), { mode: 0o600 })
      })
      .catch((error: unknown) => console.error('Could not save sign-in tokens:', error))
  }
}
