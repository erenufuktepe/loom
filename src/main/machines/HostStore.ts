import { randomUUID } from 'node:crypto'
import type { Host } from '@shared/models'
import type { LoomDatabase } from '../db/LoomDatabase'

interface HostRow {
  id: string
  kind: 'coder'
  workspace: string
  agent: string | null
  label: string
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

  /** Adding a workspace that is already known returns the existing host. */
  add(input: { workspace: string; agent: string | null }): Host {
    const existing = this.database.db
      .prepare("SELECT * FROM hosts WHERE kind = 'coder' AND workspace = ? AND agent IS ?")
      .get(input.workspace, input.agent)
    if (existing) return toHost(existing as unknown as HostRow)
    const name = input.workspace.slice(input.workspace.lastIndexOf('/') + 1)
    const host: Host = {
      id: randomUUID(),
      kind: 'coder',
      workspace: input.workspace,
      agent: input.agent,
      label: input.agent ? `${name}.${input.agent}` : name,
    }
    this.database.db
      .prepare('INSERT INTO hosts (id, kind, workspace, agent, label, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(host.id, host.kind, host.workspace, host.agent, host.label, this.now())
    return host
  }

  remove(id: string): void {
    const used = this.database.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM projects WHERE host_id = ?) + (SELECT COUNT(*) FROM project_roots WHERE host_id = ?) AS n`,
      )
      .get(id, id) as unknown as { n: number }
    if (Number(used.n) > 0) throw new Error('This workspace still has projects')
    this.database.db.prepare('DELETE FROM hosts WHERE id = ?').run(id)
  }
}

function toHost(row: HostRow): Host {
  return { id: row.id, kind: row.kind, workspace: row.workspace, agent: row.agent, label: row.label }
}
