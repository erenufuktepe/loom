import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { Project, ProjectRoot } from '@shared/models'
import type { LoomDatabase } from '../db/LoomDatabase'

interface ProjectRow {
  id: string
  name: string
  path: string
  created_at: number
  root_id: string | null
  hidden: number
  host_id: string | null
  role: string | null
}

interface RootRow {
  id: string
  name: string
  path: string
  hidden_count: number
  host_id: string | null
}

type HasJobs = (projectId: string) => boolean

export class ProjectStore {
  constructor(
    private readonly database: LoomDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  /** Visible projects; hidden repos of linked folders are left out. */
  list(): Project[] {
    return this.rows('SELECT * FROM projects WHERE hidden = 0 ORDER BY name COLLATE NOCASE').map(toProject)
  }

  get(id: string): Project | null {
    const row = this.database.db.prepare('SELECT * FROM projects WHERE id = ?').get(id)
    return row ? toProject(row as unknown as ProjectRow) : null
  }

  /** Adding a folder that is already a project returns the existing one, shown again if it was hidden. */
  add(path: string, hostId: string | null = null): Project {
    // NULLs are distinct in UNIQUE constraints, so the same local path is caught here rather than by the table.
    const existing = this.database.db.prepare('SELECT * FROM projects WHERE path = ? AND host_id IS ?').get(path, hostId)
    if (!existing) return this.insert(path, null, hostId)
    const row = existing as unknown as ProjectRow
    if (!row.hidden) return toProject(row)
    // A general chat's folder becomes an ordinary project, with the folder's own name.
    const name = row.role === 'general' ? basename(path) || path : row.name
    this.database.db.prepare('UPDATE projects SET hidden = 0, role = NULL, name = ? WHERE id = ?').run(name, row.id)
    return { ...toProject(row), name }
  }

  /** A hidden project on this computer for Loom's own jobs (the standup); the same folder returns the same one. */
  hiddenProject(path: string): Project {
    const project = this.add(path)
    this.hide(project.id)
    return project
  }

  /**
   * The hidden project a general chat runs in at `path` (a linked folder's top, or Loom's own folder). A folder that is
   * already one of your projects stays as it is, so its jobs keep showing under it.
   */
  generalProject(path: string, hostId: string | null): Project {
    const row = this.database.db
      .prepare('SELECT * FROM projects WHERE path = ? AND host_id IS ?')
      .get(path, hostId) as unknown as ProjectRow | undefined
    if (row && !row.hidden && row.role !== 'general') return toProject(row)
    const project = row ? toProject(row) : this.insert(path, null, hostId)
    const name = `General · ${basename(path) || path}`
    this.database.db.prepare("UPDATE projects SET role = 'general', hidden = 1, name = ? WHERE id = ?").run(name, project.id)
    return { ...project, name }
  }

  /** Projects general chats run in; hidden from the repo lists, their jobs still show. */
  generalProjects(): Project[] {
    return this.rows("SELECT * FROM projects WHERE role = 'general' ORDER BY name COLLATE NOCASE").map(toProject)
  }

  isGeneral(id: string): boolean {
    return this.database.db.prepare("SELECT 1 FROM projects WHERE id = ? AND role = 'general'").get(id) !== undefined
  }

  remove(id: string): void {
    this.database.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }

  roots(): ProjectRoot[] {
    const rows = this.database.db
      .prepare(
        `SELECT r.id, r.name, r.path, r.host_id, (SELECT COUNT(*) FROM projects p WHERE p.root_id = r.id AND p.hidden = 1) AS hidden_count
         FROM project_roots r ORDER BY r.name COLLATE NOCASE`,
      )
      .all() as unknown as RootRow[]
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      path: row.path,
      hiddenCount: Number(row.hidden_count),
      hostId: row.host_id,
    }))
  }

  getRoot(id: string): ProjectRoot | null {
    return this.roots().find((root) => root.id === id) ?? null
  }

  /** Linking a folder that is already linked returns the existing root. */
  addRoot(path: string, hostId: string | null = null): ProjectRoot {
    const existing = this.roots().find((root) => root.path === path && root.hostId === hostId)
    if (existing) return existing
    const id = randomUUID()
    const name = basename(path) || path
    this.database.db
      .prepare('INSERT INTO project_roots (id, name, path, created_at, host_id) VALUES (?, ?, ?, ?, ?)')
      .run(id, name, path, this.now(), hostId)
    return { id, name, path, hiddenCount: 0, hostId }
  }

  /**
   * Makes a root's projects match the repos found in it: new repos are added, a project with the same path (added
   * by hand, or under another root) joins this root, and repos that are gone are deleted unless they have jobs.
   * Returns whether the visible list changed.
   */
  sync(rootId: string, repoPaths: string[], hasJobs: HasJobs): boolean {
    return this.database.transaction(() => {
      const root = this.getRoot(rootId)
      // Unlinked while its folder was being scanned.
      if (!root) return false
      let changed = false
      const { hostId } = root
      const found = new Set(repoPaths)
      for (const path of repoPaths) {
        const row = this.database.db
          .prepare('SELECT * FROM projects WHERE path = ? AND host_id IS ?')
          .get(path, hostId) as unknown as ProjectRow | undefined
        if (!row) {
          this.insert(path, rootId, hostId)
          changed = true
        } else if (row.root_id !== rootId) {
          this.database.db.prepare('UPDATE projects SET root_id = ? WHERE id = ?').run(rootId, row.id)
          if (!row.hidden) changed = true
        }
      }
      for (const row of this.rows('SELECT * FROM projects WHERE root_id = ?', rootId)) {
        if (found.has(row.path) || hasJobs(row.id)) continue
        this.remove(row.id)
        if (!row.hidden) changed = true
      }
      return changed
    })
  }

  hide(id: string): void {
    this.database.db.prepare('UPDATE projects SET hidden = 1 WHERE id = ?').run(id)
  }

  showHidden(rootId: string): void {
    this.database.db.prepare('UPDATE projects SET hidden = 0 WHERE root_id = ?').run(rootId)
  }

  /** Unlinks a folder: its projects without jobs go, the others stay as visible projects of their own. */
  removeRoot(rootId: string, hasJobs: HasJobs): void {
    this.database.transaction(() => {
      for (const row of this.rows('SELECT * FROM projects WHERE root_id = ?', rootId)) {
        if (hasJobs(row.id)) {
          this.database.db.prepare('UPDATE projects SET root_id = NULL, hidden = 0 WHERE id = ?').run(row.id)
        } else {
          this.remove(row.id)
        }
      }
      this.database.db.prepare('DELETE FROM project_roots WHERE id = ?').run(rootId)
    })
  }

  private insert(path: string, rootId: string | null, hostId: string | null): Project {
    const project: Project = {
      id: randomUUID(),
      name: basename(path) || path,
      path,
      createdAt: this.now(),
      rootId,
      hostId,
    }
    this.database.db
      .prepare('INSERT INTO projects (id, name, path, created_at, root_id, host_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(project.id, project.name, project.path, project.createdAt, rootId, hostId)
    return project
  }

  private rows(sql: string, ...params: string[]): ProjectRow[] {
    return this.database.db.prepare(sql).all(...params) as unknown as ProjectRow[]
  }
}

function toProject(row: ProjectRow): Project {
  return { id: row.id, name: row.name, path: row.path, createdAt: row.created_at, rootId: row.root_id, hostId: row.host_id }
}
