import { randomUUID } from 'node:crypto'
import type { Host } from '@shared/models'
import type { LoomDatabase } from '../db/LoomDatabase'

interface HostRow {
  id: string
  kind: Host['kind']
  address: string
  agent: string | null
  label: string
  identity_file: string | null
  host_key: string | null
}

/** What a server is saved with once it was connected to. */
export interface ServerDetails {
  address: string
  label: string
  identityFile: string | null
  hostKey: string | null
}

export class HostStore {
  constructor(
    private readonly database: LoomDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  list(): Host[] {
    const rows = this.database.db.prepare('SELECT * FROM hosts ORDER BY label COLLATE NOCASE').all()
    return (rows as unknown as HostRow[]).map(toHost)
  }

  get(id: string): Host | null {
    const row = this.database.db.prepare('SELECT * FROM hosts WHERE id = ?').get(id)
    return row ? toHost(row as unknown as HostRow) : null
  }

  /** Adding a Coder workspace that is already known returns the existing host. */
  add(input: { address: string; agent: string | null }): Host {
    const existing = this.database.db
      .prepare("SELECT * FROM hosts WHERE kind = 'coder' AND address = ? AND agent IS ?")
      .get(input.address, input.agent)
    if (existing) return toHost(existing as unknown as HostRow)
    const name = input.address.slice(input.address.lastIndexOf('/') + 1)
    return this.insert({
      kind: 'coder',
      address: input.address,
      agent: input.agent,
      label: input.agent ? `${name}.${input.agent}` : name,
      identity_file: null,
      host_key: null,
    })
  }

  /** The server with this address, if Loom has it. */
  server(address: string): Host | null {
    const row = this.database.db.prepare("SELECT * FROM hosts WHERE kind = 'ssh' AND address = ?").get(address)
    return row ? toHost(row as unknown as HostRow) : null
  }

  /** Adds a server, or with `id` changes that one. */
  saveServer(details: ServerDetails, id?: string): Host {
    const { address, label, identityFile, hostKey } = details
    if (id === undefined) {
      return this.insert({ kind: 'ssh', address, agent: null, label, identity_file: identityFile, host_key: hostKey })
    }
    this.database.db
      .prepare("UPDATE hosts SET address = ?, label = ?, identity_file = ?, host_key = ? WHERE id = ? AND kind = 'ssh'")
      .run(address, label, identityFile, hostKey, id)
    const host = this.get(id)
    if (!host) throw new Error('This machine is no longer in Loom.')
    return host
  }

  private insert(row: Omit<HostRow, 'id'>): Host {
    const id = randomUUID()
    this.database.db
      .prepare(
        'INSERT INTO hosts (id, kind, address, agent, label, identity_file, host_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, row.kind, row.address, row.agent, row.label, row.identity_file, row.host_key, this.now())
    return toHost({ id, ...row })
  }

  remove(id: string): void {
    const used = this.database.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM projects WHERE host_id = ?) + (SELECT COUNT(*) FROM project_roots WHERE host_id = ?) AS n`,
      )
      .get(id, id) as unknown as { n: number }
    if (Number(used.n) > 0) throw new Error('This machine still has repos or workspaces. Remove those first.')
    this.database.db.prepare('DELETE FROM hosts WHERE id = ?').run(id)
  }
}

function toHost(row: HostRow): Host {
  const { id, kind, address, agent, label } = row
  if (kind === 'coder') return { id, kind, address, agent, label }
  return { id, kind, address, agent, label, identityFile: row.identity_file, hostKey: row.host_key }
}
