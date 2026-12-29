import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { dump, load } from 'js-yaml'
import type { KubeContext, KubeFile, KubeFolder, KubeSaveInput } from '../../shared/models'
import type { Machine } from '../machines/Machine'
import type { SettingsStore } from '../settings/SettingsStore'

/** Bigger files aren't kubeconfigs; also the most a picked local file may be. */
const MAX_BYTES = 1024 * 1024
/** Files read per folder, so a folder picked by mistake doesn't pull thousands over SFTP. */
const MAX_FILES = 50
/** Names that are kubeconfigs by convention: an unreadable one shows its error instead of being skipped. */
const KUBE_NAME = /(^config$|\.ya?ml$|\.conf(ig)?$|kubeconfig)/i
const LISTS = ['clusters', 'contexts', 'users'] as const

type Named = { name: string; [key: string]: unknown }
type KubeConfig = Record<string, unknown> & Partial<Record<(typeof LISTS)[number], Named[]>>

export interface KubeConfigDeps {
  settings: Pick<SettingsStore, 'get' | 'set'>
  machine: (hostId: string | null) => Promise<Machine>
  /** A file chosen in a native dialog on this computer; null when cancelled. */
  pickFile: () => Promise<string | null>
  /** A folder chosen in a native dialog on this computer; null when cancelled. */
  pickFolder: () => Promise<string | null>
  readLocal?: (path: string) => Promise<Buffer>
}

/**
 * Kubeconfigs in folders you pick per machine (this computer or another machine): lists their contexts without any
 * credential, and adds or updates files, written readable by you only. Claude never sees or writes them through Loom.
 */
export class KubeConfigService {
  constructor(private readonly deps: KubeConfigDeps) {}

  folders(hostId: string | null): string[] {
    return this.deps.settings.get<string[]>(foldersKey(hostId)) ?? []
  }

  /** Every folder's kubeconfigs; with `read` false only the folders (a machine Loom isn't connected to). */
  async list(hostId: string | null, read = true): Promise<KubeFolder[]> {
    const folders = this.folders(hostId)
    if (!read) return folders.map((path) => ({ path, files: null, error: null }))
    const machine = await this.deps.machine(hostId)
    return Promise.all(folders.map((path) => readFolder(machine, path)))
  }

  /** Adds a folder to watch: `path` on another machine, or one picked in a dialog on this computer when null. */
  async addFolder(hostId: string | null, path: string | null): Promise<KubeFolder[]> {
    const chosen = path ?? (hostId === null ? await this.deps.pickFolder() : null)
    if (!chosen) return this.list(hostId)
    const machine = await this.deps.machine(hostId)
    const folder = trimSeparators(chosen)
    const info = await machine.stat(folder)
    if (!info?.isDirectory) throw new Error(`${folder} isn't a folder.`)
    const folders = this.folders(hostId)
    if (!folders.includes(folder)) this.deps.settings.set(foldersKey(hostId), [...folders, folder])
    return this.list(hostId)
  }

  removeFolder(hostId: string | null, path: string): void {
    this.deps.settings.set(
      foldersKey(hostId),
      this.folders(hostId).filter((folder) => folder !== path),
    )
  }

  /** Writes a kubeconfig into a watched folder: new, replacing the file, or merged into it (by name, yours win). */
  async save(hostId: string | null, input: KubeSaveInput): Promise<KubeFolder[]> {
    if (!this.folders(hostId).includes(input.folder)) throw new Error('Add that folder to Loom first.')
    const name = input.name.trim()
    if (!name || name === '.' || name === '..' || /[\\/]/.test(name) || name.endsWith('.bak')) {
      throw new Error('Name the file without folders, like config or dev.yaml.')
    }
    const incoming = parseKubeconfig(input.text)
    const machine = await this.deps.machine(hostId)
    const path = machine.path.join(input.folder, name)
    const existing = await machine.stat(path)
    if (existing?.isDirectory) throw new Error(`${name} is a folder.`)
    let text = input.text
    if (existing) {
      if (input.mode === 'new') throw new Error(`${name} already exists. Replace it or merge into it.`)
      const old = (await machine.readFile(path)).toString('utf8')
      if (input.mode === 'merge') text = dump(mergeKubeconfigs(parseKubeconfig(old), incoming), { lineWidth: -1, noRefs: true })
      await writePrivate(machine, `${path}.bak`, old)
    }
    await writePrivate(machine, path, text)
    return this.list(hostId)
  }

  /** A kubeconfig file from this computer, picked in a dialog, to save on a machine; null when cancelled. */
  async localFile(): Promise<{ name: string; text: string } | null> {
    const path = await this.deps.pickFile()
    if (!path) return null
    const bytes = await (this.deps.readLocal ?? readFile)(path)
    if (bytes.length > MAX_BYTES) throw new Error("That file is too big to be a kubeconfig.")
    const text = bytes.toString('utf8')
    parseKubeconfig(text)
    return { name: basename(path), text }
  }
}

async function readFolder(machine: Machine, path: string): Promise<KubeFolder> {
  try {
    const entries = await machine.readdir(path)
    const names = entries
      .filter((entry) => entry.kind === 'file' && !entry.name.startsWith('.') && !entry.name.endsWith('.bak'))
      .map((entry) => entry.name)
      .sort()
      .slice(0, MAX_FILES)
    const files = await Promise.all(names.map((name) => readKubeFile(machine, machine.path.join(path, name), name)))
    return { path, files: files.filter((file): file is KubeFile => file !== null), error: null }
  } catch (error) {
    return { path, files: [], error: error instanceof Error ? error.message : String(error) }
  }
}

/** The file's contexts, or null when it isn't a kubeconfig (a stray file in the folder). */
async function readKubeFile(machine: Machine, path: string, name: string): Promise<KubeFile | null> {
  const conventional = KUBE_NAME.test(name)
  const info = await machine.stat(path).catch(() => null)
  if (!info || info.size > MAX_BYTES) return null
  const base = { name, path, mtimeMs: info.mtimeMs, currentContext: null, contexts: [] }
  try {
    const config = parseKubeconfig((await machine.readFile(path)).toString('utf8'))
    return { ...base, ...summarise(config), error: null }
  } catch (error) {
    return conventional ? { ...base, error: error instanceof Error ? error.message : String(error) } : null
  }
}

/** Parses YAML that has to be a kubeconfig: an object with clusters, contexts or users, each entry named. */
export function parseKubeconfig(text: string): KubeConfig {
  let value: unknown
  try {
    value = load(text)
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error)
    throw new Error(`That isn't valid YAML: ${reason}`, { cause: error })
  }
  if (!isRecord(value) || !(value.kind === 'Config' || LISTS.some((list) => Array.isArray(value[list])))) {
    throw new Error("That isn't a kubeconfig: it has no clusters, contexts or users.")
  }
  for (const list of LISTS) {
    const entries = value[list]
    if (entries === undefined || entries === null) continue
    if (!Array.isArray(entries) || !entries.every((entry) => isRecord(entry) && typeof entry.name === 'string')) {
      throw new Error(`Every entry in ${list} needs a name.`)
    }
  }
  return value as KubeConfig
}

/** `incoming`'s clusters, contexts and users replace `base`'s of the same name; the rest of `base` stays. */
export function mergeKubeconfigs(base: KubeConfig, incoming: KubeConfig): KubeConfig {
  const merged: KubeConfig = { ...base }
  for (const list of LISTS) {
    const entries = [...(base[list] ?? [])]
    for (const entry of incoming[list] ?? []) {
      const at = entries.findIndex((existing) => existing.name === entry.name)
      if (at === -1) entries.push(entry)
      else entries[at] = entry
    }
    if (entries.length > 0 || base[list]) merged[list] = entries
  }
  if (!merged['current-context'] && incoming['current-context']) merged['current-context'] = incoming['current-context']
  return merged
}

/** What a kubeconfig points at, with no token, key, certificate or password. */
export function summarise(config: KubeConfig): Pick<KubeFile, 'currentContext' | 'contexts'> {
  const byName = (list: (typeof LISTS)[number], name: unknown) =>
    (config[list] ?? []).find((entry) => entry.name === name)
  const contexts = (config.contexts ?? []).map((entry): KubeContext => {
    const context = isRecord(entry.context) ? entry.context : {}
    const cluster = byName('clusters', context.cluster)?.cluster
    const user = byName('users', context.user)?.user
    return {
      name: entry.name,
      cluster: text(context.cluster),
      server: isRecord(cluster) ? text(cluster.server) : null,
      namespace: text(context.namespace),
      user: text(context.user),
      auth: authKind(user),
    }
  })
  return { currentContext: text(config['current-context']), contexts }
}

function authKind(user: unknown): string {
  if (!isRecord(user)) return 'none'
  if (isRecord(user.exec)) return text(user.exec.command) ? `exec: ${basename(String(user.exec.command))}` : 'exec'
  if (isRecord(user['auth-provider'])) return `provider: ${text(user['auth-provider'].name) ?? 'unknown'}`
  if (user.token || user.tokenFile) return 'token'
  if (user['client-certificate'] || user['client-certificate-data']) return 'certificate'
  if (user.username) return 'basic'
  return 'none'
}

/** Writes a file only its owner can read: created empty and `chmod 600` first, so the content is never exposed. */
async function writePrivate(machine: Machine, path: string, content: string): Promise<void> {
  // Windows has no chmod; a file in the user's profile is already theirs alone.
  if (machine.path.sep === '/') {
    if (!(await machine.stat(path))) await machine.writeFile(path, '')
    await machine.exec('chmod', ['600', '--', path])
  }
  await machine.writeFile(path, content)
}

function trimSeparators(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, '')
  return trimmed || path.trim()
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const foldersKey = (hostId: string | null) => `kube.folders.${hostId ?? 'local'}`
