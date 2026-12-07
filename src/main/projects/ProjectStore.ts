import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { Project } from '@shared/models'
import type { LoomDatabase } from '../db/LoomDatabase'

interface ProjectRow {
  id: string
  name: string
  path: string
  created_at: number
}

export class ProjectStore {
  constructor(
    private readonly database: LoomDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  list(): Project[] {
    const rows = this.database.db.prepare('SELECT * FROM projects ORDER BY name COLLATE NOCASE').all()
    return (rows as unknown as ProjectRow[]).map(toProject)
  }

  get(id: string): Project | null {
    const row = this.database.db.prepare('SELECT * FROM projects WHERE id = ?').get(id)
    return row ? toProject(row as unknown as ProjectRow) : null
  }

  /** Adding a folder that is already a project returns the existing one. */
  add(path: string): Project {
    const existing = this.database.db.prepare('SELECT * FROM projects WHERE path = ?').get(path)
    if (existing) return toProject(existing as unknown as ProjectRow)

    const project: Project = { id: randomUUID(), name: basename(path) || path, path, createdAt: this.now() }
    this.database.db
      .prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)')
      .run(project.id, project.name, project.path, project.createdAt)
    return project
  }

  remove(id: string): void {
    this.database.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }
}

function toProject(row: ProjectRow): Project {
  return { id: row.id, name: row.name, path: row.path, createdAt: row.created_at }
}
