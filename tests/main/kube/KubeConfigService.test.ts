import { posix } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  KubeConfigService,
  mergeKubeconfigs,
  parseKubeconfig,
  summarise,
} from '../../../src/main/kube/KubeConfigService'
import type { DirEntry, FileInfo, Machine } from '../../../src/main/machines/Machine'

/** A POSIX workspace held in memory; it records every write and command in order. */
class MemoryMachine implements Machine {
  readonly hostId = 'h1'
  readonly path = posix
  files = new Map<string, string>()
  dirs = new Set<string>(['/home/me', '/home/me/.kube'])
  log: string[] = []

  exec(command: string, args: string[]) {
    this.log.push(`${command} ${args.join(' ')}`)
    return Promise.resolve('')
  }
  readFile(path: string) {
    const text = this.files.get(path)
    return text === undefined ? Promise.reject(new Error(`no ${path}`)) : Promise.resolve(Buffer.from(text))
  }
  writeFile(path: string, text: string) {
    this.log.push(`write ${path} ${text.length}`)
    this.files.set(path, text)
    return Promise.resolve()
  }
  stat(path: string): Promise<FileInfo | null> {
    if (this.dirs.has(path)) return Promise.resolve({ size: 0, mtimeMs: 0, isDirectory: true })
    const text = this.files.get(path)
    return Promise.resolve(text === undefined ? null : { size: text.length, mtimeMs: 5, isDirectory: false })
  }
  readdir(path: string): Promise<DirEntry[]> {
    if (!this.dirs.has(path)) return Promise.reject(new Error(`no ${path}`))
    const names = [...this.files.keys()].filter((file) => posix.dirname(file) === path).map((file) => posix.basename(file))
    return Promise.resolve(names.map((name) => ({ name, kind: 'file' as const })))
  }
  homeDir() {
    return Promise.resolve('/home/me')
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
}

const DEV = `apiVersion: v1
kind: Config
current-context: dev
clusters:
  - name: dev
    cluster: { server: https://dev.example.test:6443, certificate-authority-data: Q0E= }
contexts:
  - name: dev
    context: { cluster: dev, user: dev-user, namespace: apps }
users:
  - name: dev-user
    user: { token: secret-token }
`

const PROD = `clusters:
  - name: prod
    cluster: { server: https://prod.example.test }
  - name: dev
    cluster: { server: https://dev2.example.test }
contexts:
  - name: prod
    context: { cluster: prod, user: prod-user }
users:
  - name: prod-user
    user:
      exec: { command: /usr/local/bin/kubelogin, args: [get-token] }
current-context: prod
`

describe('KubeConfigService', () => {
  let machine: MemoryMachine
  let settings: MapSettings
  let picked: string | null
  let kube: KubeConfigService

  beforeEach(() => {
    machine = new MemoryMachine()
    settings = new MapSettings()
    picked = null
    kube = new KubeConfigService({
      settings,
      machine: () => Promise.resolve(machine),
      pickFile: () => Promise.resolve(picked),
      pickFolder: () => Promise.resolve(null),
      readLocal: (path) => Promise.resolve(Buffer.from(path === '/local/big' ? 'x'.repeat(2 * 1024 * 1024) : DEV)),
    })
  })

  it('lists the contexts of the kubeconfigs in a watched folder, never their credentials', async () => {
    machine.files.set('/home/me/.kube/config', DEV)
    machine.files.set('/home/me/.kube/notes.txt', 'just text')
    machine.files.set('/home/me/.kube/broken.yaml', 'a: [')
    machine.files.set('/home/me/.kube/config.bak', DEV)
    const folders = await kube.addFolder('h1', '/home/me/.kube/')
    expect(settings.get('kube.folders.h1')).toEqual(['/home/me/.kube'])
    const files = folders[0]!.files!
    expect(files.map((file) => file.name)).toEqual(['broken.yaml', 'config'])
    expect(files[0]!.error).toMatch(/valid YAML/)
    expect(files[1]).toMatchObject({
      currentContext: 'dev',
      contexts: [
        { name: 'dev', cluster: 'dev', server: 'https://dev.example.test:6443', namespace: 'apps', user: 'dev-user', auth: 'token' },
      ],
    })
    expect(JSON.stringify(folders)).not.toContain('secret-token')
    expect(JSON.stringify(folders)).not.toContain('Q0E=')
  })

  it("lists only the folders of a workspace it isn't reading, and refuses a path that isn't a folder", async () => {
    settings.set('kube.folders.h1', ['/home/me/.kube'])
    expect(await kube.list('h1', false)).toEqual([{ path: '/home/me/.kube', files: null, error: null }])
    await expect(kube.addFolder('h1', '/nowhere')).rejects.toThrow("isn't a folder")
  })

  it('writes a new file readable by its owner only, before any content lands in it', async () => {
    await kube.addFolder('h1', '/home/me/.kube')
    await kube.save('h1', { folder: '/home/me/.kube', name: 'dev.yaml', text: DEV, mode: 'new' })
    expect(machine.log).toEqual([
      'write /home/me/.kube/dev.yaml 0',
      'chmod 600 -- /home/me/.kube/dev.yaml',
      `write /home/me/.kube/dev.yaml ${DEV.length}`,
    ])
    await expect(
      kube.save('h1', { folder: '/home/me/.kube', name: 'dev.yaml', text: DEV, mode: 'new' }),
    ).rejects.toThrow('already exists')
  })

  it('replaces or merges an existing file, keeping the old one as .bak', async () => {
    machine.files.set('/home/me/.kube/config', DEV)
    await kube.addFolder('h1', '/home/me/.kube')
    const merged = await kube.save('h1', { folder: '/home/me/.kube', name: 'config', text: PROD, mode: 'merge' })
    expect(machine.files.get('/home/me/.kube/config.bak')).toBe(DEV)
    const config = merged[0]!.files!.find((file) => file.name === 'config')!
    expect(config.currentContext).toBe('dev')
    expect(config.contexts.map((context) => [context.name, context.server, context.auth])).toEqual([
      ['dev', 'https://dev2.example.test', 'token'],
      ['prod', 'https://prod.example.test', 'exec: kubelogin'],
    ])
    await kube.save('h1', { folder: '/home/me/.kube', name: 'config', text: PROD, mode: 'replace' })
    expect(machine.files.get('/home/me/.kube/config')).toBe(PROD)
  })

  it('only writes kubeconfigs, by plain name, into folders it watches', async () => {
    const save = (folder: string, name: string, text = DEV) => kube.save('h1', { folder, name, text, mode: 'new' })
    await expect(save('/home/me/.kube', 'config')).rejects.toThrow('Add that folder')
    await kube.addFolder('h1', '/home/me/.kube')
    await expect(save('/home/me/.kube', '../.bashrc')).rejects.toThrow('without folders')
    await expect(save('/home/me/.kube', 'config.bak')).rejects.toThrow('without folders')
    await expect(save('/home/me/.kube', 'x.yaml', 'hello: world')).rejects.toThrow("isn't a kubeconfig")
    expect(machine.files.size).toBe(0)
  })

  it('stops watching a folder, leaving its files', async () => {
    machine.files.set('/home/me/.kube/config', DEV)
    await kube.addFolder('h1', '/home/me/.kube')
    kube.removeFolder('h1', '/home/me/.kube')
    expect(kube.folders('h1')).toEqual([])
    expect(machine.files.has('/home/me/.kube/config')).toBe(true)
  })

  it('reads a kubeconfig picked on this computer, refusing a big file', async () => {
    expect(await kube.localFile()).toBeNull()
    picked = '/local/dev.yaml'
    expect(await kube.localFile()).toEqual({ name: 'dev.yaml', text: DEV })
    picked = '/local/big'
    await expect(kube.localFile()).rejects.toThrow('too big')
  })
})

describe('parseKubeconfig', () => {
  it('needs clusters, contexts or users, each entry named', () => {
    expect(parseKubeconfig('kind: Config').kind).toBe('Config')
    expect(() => parseKubeconfig('- a')).toThrow("isn't a kubeconfig")
    expect(() => parseKubeconfig('contexts:\n  - context: {}')).toThrow('needs a name')
    expect(() => parseKubeconfig('key: "open')).toThrow('valid YAML')
  })
})

describe('mergeKubeconfigs', () => {
  it('keeps the base current context and fills it from the incoming file when missing', () => {
    const base = parseKubeconfig('contexts: []')
    expect(mergeKubeconfigs(base, parseKubeconfig(PROD))['current-context']).toBe('prod')
    expect(mergeKubeconfigs(parseKubeconfig(DEV), parseKubeconfig(PROD))['current-context']).toBe('dev')
  })
})

describe('summarise', () => {
  it('names each sign-in kind', () => {
    const config = parseKubeconfig(`contexts:
  - { name: a, context: { user: a } }
  - { name: b, context: { user: b } }
  - { name: c, context: { user: c } }
  - { name: d, context: { user: missing } }
users:
  - { name: a, user: { client-certificate-data: x } }
  - { name: b, user: { auth-provider: { name: oidc } } }
  - { name: c, user: { username: me, password: pw } }
`)
    expect(summarise(config).contexts.map((context) => context.auth)).toEqual([
      'certificate',
      'provider: oidc',
      'basic',
      'none',
    ])
  })
})
