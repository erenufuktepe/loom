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
    expect({ ...database.db.prepare('PRAGMA user_version').get() }).toEqual({ user_version: 4 })
    database.close()
  })
})
