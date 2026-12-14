import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { LoomDatabase } from '../../../src/main/db/LoomDatabase'

describe('LoomDatabase', () => {
  it('upgrades a version 1 database and keeps its jobs', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const v1 = new DatabaseSync(file)
    v1.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, skill TEXT,
        session_id TEXT, status TEXT NOT NULL, cost_usd REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE transcript_items (job_id TEXT NOT NULL, seq INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (job_id, seq));
      INSERT INTO projects VALUES ('p', 'app', '/app', 1);
      INSERT INTO jobs VALUES ('j', 'p', 'Old job', 'chat', NULL, NULL, 'idle', 0, 1, 1);
      PRAGMA user_version = 1;
    `)
    v1.close()

    const database = new LoomDatabase(file)
    const job = database.db.prepare('SELECT title, jira_key, turn_started_at, last_outcome FROM jobs').get()
    expect({ ...job }).toEqual({ title: 'Old job', jira_key: null, turn_started_at: null, last_outcome: null })
    expect({ ...database.db.prepare('PRAGMA user_version').get() }).toEqual({ user_version: 7 })
    database.close()
  })

  it('upgrades a version 5 database without losing projects, roots, jobs or transcripts', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const old = new DatabaseSync(file)
    old.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE project_roots (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL,
        root_id TEXT REFERENCES project_roots(id) ON DELETE SET NULL, hidden INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
        kind TEXT NOT NULL, skill TEXT, session_id TEXT, status TEXT NOT NULL, cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, jira_key TEXT, worktree TEXT, turn_started_at INTEGER, last_outcome TEXT);
      CREATE TABLE transcript_items (job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, seq INTEGER NOT NULL, json TEXT NOT NULL,
        PRIMARY KEY (job_id, seq));
      INSERT INTO project_roots VALUES ('r', 'code', '/code', 1);
      INSERT INTO projects VALUES ('p', 'app', '/code/app', 1, 'r', 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at) VALUES ('j', 'p', 'Old job', 'chat', 'idle', 1, 1);
      INSERT INTO transcript_items VALUES ('j', 0, '{}');
      PRAGMA user_version = 5;
    `)
    old.close()

    const database = new LoomDatabase(file)
    const one = (sql: string) => ({ ...database.db.prepare(sql).get() })
    expect(one('PRAGMA user_version')).toEqual({ user_version: 7 })
    expect(one('SELECT id, root_id, hidden, host_id FROM projects')).toEqual({ id: 'p', root_id: 'r', hidden: 1, host_id: null })
    expect(one('SELECT id, host_id FROM project_roots')).toEqual({ id: 'r', host_id: null })
    expect(one('SELECT id, project_id FROM jobs')).toEqual({ id: 'j', project_id: 'p' })
    expect(one('SELECT job_id, seq FROM transcript_items')).toEqual({ job_id: 'j', seq: 0 })
    expect(one('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
    database.close()
  })

  it('upgrades a version 6 database and leaves old jobs with no model, effort or mode', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const old = new DatabaseSync(file)
    old.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
        kind TEXT NOT NULL, skill TEXT, session_id TEXT, status TEXT NOT NULL, cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, jira_key TEXT, worktree TEXT, turn_started_at INTEGER, last_outcome TEXT);
      INSERT INTO projects VALUES ('p', 'app', '/app', 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at) VALUES ('j', 'p', 'Old job', 'chat', 'idle', 1, 1);
      PRAGMA user_version = 6;
    `)
    old.close()

    const database = new LoomDatabase(file)
    expect({ ...database.db.prepare('PRAGMA user_version').get() }).toEqual({ user_version: 7 })
    expect({ ...database.db.prepare('SELECT title, model, effort, mode FROM jobs').get() }).toEqual({
      title: 'Old job',
      model: null,
      effort: null,
      mode: null,
    })
    database.close()
  })
})
