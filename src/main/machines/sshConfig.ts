import { globSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

/** A server as you type it: `name`, `user@name` or `user@name:port`; a name from `~/.ssh/config` works too. */
export interface ServerAddress {
  user: string | null
  host: string
  port: number | null
}

// Strict, because it ends up in ssh's arguments: nothing that starts with a dash, no spaces or shell characters.
const ADDRESS = /^(?:([A-Za-z0-9_][\w.+-]*)@)?(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9_][\w.-]*)(?::(\d{1,5}))?$/

export function parseAddress(text: string): ServerAddress | null {
  const match = ADDRESS.exec(text.trim())
  if (!match) return null
  const port = match[3] === undefined ? null : Number(match[3])
  if (port !== null && (port < 1 || port > 65535)) return null
  return { user: match[1] ?? null, host: match[2]!.replace(/^\[|\]$/g, ''), port }
}

/** How to reach a server, after `~/.ssh/config` had its say. */
export interface ServerRoute {
  hostname: string
  port: number
  user: string
  identityFiles: string[]
  /** Only the named keys may be offered, not everything the agent holds. */
  identitiesOnly: boolean
  /** Null: the usual agent; `none`: no agent. */
  identityAgent: string | null
  proxyJump: string | null
  proxyCommand: string | null
  knownHostsFiles: string[]
  /** The name to look up in known_hosts instead of the hostname. */
  hostKeyAlias: string | null
}

/** Reads the output of `ssh -G`: one lower-case option a line. */
export function parseRoute(output: string, home = homedir()): ServerRoute {
  const options = new Map<string, string[]>()
  for (const line of output.split(/\r?\n/)) {
    const space = line.indexOf(' ')
    if (space < 1) continue
    const name = line.slice(0, space).toLowerCase()
    options.set(name, [...(options.get(name) ?? []), line.slice(space + 1).trim()])
  }
  const one = (name: string) => options.get(name)?.[0] ?? null
  const unlessNone = (value: string | null) => (value === null || value.toLowerCase() === 'none' ? null : value)
  const hostname = one('hostname') ?? ''
  const user = one('user') ?? ''
  const port = Number(one('port') ?? 22)
  const path = (value: string) =>
    expandHome(
      value.replace(/^"|"$/g, '').replace(/%([dhrp%])/g, (_, token: string) => ({ d: home, h: hostname, r: user, p: String(port), '%': '%' })[token]!),
      home,
    )
  return {
    hostname,
    port,
    user,
    identityFiles: (options.get('identityfile') ?? []).filter((file) => file.toLowerCase() !== 'none').map(path),
    identitiesOnly: one('identitiesonly') === 'yes',
    identityAgent: one('identityagent'),
    proxyJump: unlessNone(one('proxyjump')),
    proxyCommand: unlessNone(one('proxycommand')),
    // The default two are listed on one line; a path with spaces can't be told apart there, so the usual file is always read.
    knownHostsFiles: [
      ...new Set([
        join(home, '.ssh', 'known_hosts'),
        ...['userknownhostsfile', 'globalknownhostsfile'].flatMap((name) => (one(name) ?? '').split(/\s+/).filter(Boolean).map(path)),
      ]),
    ],
    hostKeyAlias: one('hostkeyalias'),
  }
}

export function expandHome(path: string, home = homedir()): string {
  return /^~(?=$|[\\/])/.test(path) ? join(home, path.slice(1)) : path
}

/** The servers named in `~/.ssh/config` and the files it includes; patterns are left out. */
export function configuredServers(file = join(homedir(), '.ssh', 'config'), depth = 0): string[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const names = text.split(/\r?\n/).flatMap((line) => {
    const [, keyword = '', rest = ''] = /^\s*(\w+)(?:\s*=\s*|\s+)(.*)$/.exec(line) ?? []
    const values = rest.replace(/\s#.*$/, '').split(/\s+/).map((value) => value.replace(/^"|"$/g, '')).filter(Boolean)
    if (keyword.toLowerCase() === 'host') return values.filter((name) => !/[*?!]/.test(name) && parseAddress(name))
    if (keyword.toLowerCase() !== 'include' || depth > 4) return []
    return values.flatMap((pattern) => {
      const path = expandHome(pattern)
      const from = isAbsolute(path) ? path : join(homedir(), '.ssh', path)
      return globSync(from.replaceAll('\\', '/')).flatMap((included) => configuredServers(included, depth + 1))
    })
  })
  return [...new Set(names)]
}
