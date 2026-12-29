import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { LoomDatabase } from '../../../src/main/db/LoomDatabase'

/** The hosts table as it was before servers: Coder workspaces only. */
const HOSTS = `CREATE TABLE hosts (id TEXT PRIMARY KEY, kind TEXT NOT NULL, workspace TEXT NOT NULL, agent TEXT,
  label TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (kind, workspace, agent));`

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
    expect({ ...database.db.prepare('PRAGMA user_version').get() }).toEqual({ user_version: 14 })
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
    expect(one('PRAGMA user_version')).toEqual({ user_version: 14 })
    expect(one('SELECT id, root_id, hidden, host_id FROM projects')).toEqual({ id: 'p', root_id: 'r', hidden: 1, host_id: null })
    expect(one('SELECT id, host_id FROM project_roots')).toEqual({ id: 'r', host_id: null })
    expect(one('SELECT id, project_id FROM jobs')).toEqual({ id: 'j', project_id: 'p' })
    expect(one('SELECT job_id, seq FROM transcript_items')).toEqual({ job_id: 'j', seq: 0 })
    expect(one('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
    database.close()
  })

  it('upgrades a version 6 database: old jobs get Opus at medium effort and the auto mode', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const old = new DatabaseSync(file)
    old.exec(`
      CREATE TABLE transcript_items (job_id TEXT NOT NULL, seq INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (job_id, seq));
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
        kind TEXT NOT NULL, skill TEXT, session_id TEXT, status TEXT NOT NULL, cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, jira_key TEXT, worktree TEXT, turn_started_at INTEGER, last_outcome TEXT);
      INSERT INTO projects VALUES ('p', 'app', '/app', 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at) VALUES ('j', 'p', 'Old job', 'chat', 'idle', 1, 1);
      ${HOSTS}
      PRAGMA user_version = 6;
    `)
    old.close()

    const database = new LoomDatabase(file)
    expect({ ...database.db.prepare('PRAGMA user_version').get() }).toEqual({ user_version: 14 })
    expect({ ...database.db.prepare('SELECT title, model, effort, mode FROM jobs').get() }).toEqual({
      title: 'Old job',
      model: 'opus',
      effort: 'medium',
      mode: 'auto',
    })
    database.close()
  })

  const version7 = (settings: string) => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const old = new DatabaseSync(file)
    old.exec(`
      CREATE TABLE transcript_items (job_id TEXT NOT NULL, seq INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (job_id, seq));
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
        kind TEXT NOT NULL, skill TEXT, session_id TEXT, status TEXT NOT NULL, cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, jira_key TEXT, worktree TEXT, turn_started_at INTEGER, last_outcome TEXT,
        model TEXT, effort TEXT, mode TEXT);
      INSERT INTO projects VALUES ('p', 'app', '/app', 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at) VALUES ('old', 'p', 'Old', 'chat', 'idle', 1, 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at, mode)
        VALUES ('new', 'p', 'New', 'chat', 'idle', 1, 1, 'acceptEdits');
      ${settings}
      ${HOSTS}
      PRAGMA user_version = 7;
    `)
    old.close()
    const database = new LoomDatabase(file)
    const modes = database.db.prepare('SELECT id, mode FROM jobs ORDER BY id').all().map((row) => ({ ...row }))
    database.close()
    return modes
  }

  it('upgrades a version 7 database: a job with no mode gets the last chosen mode, others keep theirs', () => {
    const settings = `INSERT INTO settings VALUES ('jobs.lastChoices', '{"model":null,"effort":null,"mode":"plan"}');
      INSERT INTO settings VALUES ('jobs.approvalMode', '"default"');`
    expect(version7(settings)).toEqual([
      { id: 'new', mode: 'acceptEdits' },
      { id: 'old', mode: 'plan' },
    ])
  })

  it('upgrades a version 7 database: with no last choices, a job with no mode gets the old approval mode, else auto', () => {
    expect(version7(`INSERT INTO settings VALUES ('jobs.approvalMode', '"default"');`)).toContainEqual({ id: 'old', mode: 'default' })
    const unknown = `INSERT INTO settings VALUES ('jobs.lastChoices', '{"mode":"bypassPermissions"}');
      INSERT INTO settings VALUES ('jobs.approvalMode', 'not json');`
    expect(version7(unknown)).toContainEqual({ id: 'old', mode: 'auto' })
    expect(version7('')).toContainEqual({ id: 'old', mode: 'auto' })
  })

  it('upgrades a version 8 database: jobs from a Jira card keep their title as jira, others start auto', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const old = new DatabaseSync(file)
    old.exec(`
      CREATE TABLE transcript_items (job_id TEXT NOT NULL, seq INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (job_id, seq));
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
        kind TEXT NOT NULL, skill TEXT, session_id TEXT, status TEXT NOT NULL, cost_usd REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, jira_key TEXT, worktree TEXT, turn_started_at INTEGER, last_outcome TEXT,
        model TEXT, effort TEXT, mode TEXT);
      INSERT INTO projects VALUES ('p', 'app', '/app', 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at) VALUES ('chat', 'p', 'Fix it', 'chat', 'idle', 1, 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at, jira_key)
        VALUES ('card', 'p', 'APP-1 Login', 'chat', 'idle', 1, 1, 'APP-1');
      ${HOSTS}
      PRAGMA user_version = 8;
    `)
    old.close()
    const database = new LoomDatabase(file)
    expect({ ...database.db.prepare('PRAGMA user_version').get() }).toEqual({ user_version: 14 })
    const rows = database.db.prepare('SELECT id, title, title_source FROM jobs ORDER BY id').all().map((row) => ({ ...row }))
    expect(rows).toEqual([
      { id: 'card', title: 'APP-1 Login', title_source: 'jira' },
      { id: 'chat', title: 'Fix it', title_source: 'auto' },
    ])
    database.close()
  })

  it("moves jobs on Claude Code's default model to Opus at medium effort", () => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const old = new DatabaseSync(file)
    old.exec(`
      CREATE TABLE transcript_items (job_id TEXT NOT NULL, seq INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (job_id, seq));
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL, role TEXT);
      CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, model TEXT, effort TEXT);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at, model, effort) VALUES
        ('plain', 'p', 'a', 'chat', 'idle', 1, 1, NULL, NULL),
        ('high', 'p', 'b', 'chat', 'idle', 1, 1, NULL, 'high'),
        ('haiku', 'p', 'c', 'chat', 'idle', 1, 1, 'haiku', NULL);
      ${HOSTS}
      PRAGMA user_version = 10;
    `)
    old.close()
    const database = new LoomDatabase(file)
    const rows = database.db.prepare('SELECT id, model, effort FROM jobs ORDER BY id').all().map((row) => ({ ...row }))
    expect(rows).toEqual([
      { id: 'haiku', model: 'haiku', effort: null },
      { id: 'high', model: 'opus', effort: 'high' },
      { id: 'plain', model: 'opus', effort: 'medium' },
    ])
    database.close()
  })

  it('indexes what was said in the conversations a version 11 database already has', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'loom-db-')), 'loom.db')
    const old = new LoomDatabase(file)
    // Back to version 11: without the index and what came after it.
    old.db.exec(`
      DROP TRIGGER transcript_items_said;
      DROP TABLE chat_search;
      DROP TABLE chat_messages;
      ALTER TABLE jobs DROP COLUMN unread;
      ALTER TABLE hosts DROP COLUMN identity_file;
      ALTER TABLE hosts DROP COLUMN host_key;
      ALTER TABLE hosts RENAME COLUMN address TO workspace;
      PRAGMA user_version = 11;
      INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'app', '/app', 1);
      INSERT INTO jobs (id, project_id, title, kind, status, created_at, updated_at) VALUES ('j', 'p', 'Old', 'chat', 'idle', 1, 1);
      INSERT INTO transcript_items VALUES
        ('j', 1, '{"kind":"user","text":"why is login slow"}'),
        ('j', 2, '{"kind":"tool-result","toolUseId":"t","text":"login.ts","isError":false}'),
        ('j', 3, 'not json'),
        ('j', 4, '{"kind":"user","text":""}'),
        ('j', 5, '{"kind":"assistant","text":"the cache is cold"}');
    `)
    old.close()

    const database = new LoomDatabase(file)
    const said = (words: string) =>
      database.db.prepare('SELECT text FROM chat_messages WHERE id IN (SELECT rowid FROM chat_search WHERE chat_search MATCH ?)').all(words)
    expect(said('login').map((row) => row.text)).toEqual(['why is login slow'])
    expect(said('cache').map((row) => row.text)).toEqual(['the cache is cold'])
    expect({ ...database.db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get() }).toEqual({ n: 2 })
    database.db.exec("INSERT INTO chat_search (chat_search, rank) VALUES ('integrity-check', 1)")
    database.close()
  })
})
