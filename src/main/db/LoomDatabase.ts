import { DatabaseSync, type StatementSync } from 'node:sqlite'

const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    skill TEXT,
    session_id TEXT,
    status TEXT NOT NULL,
    cost_usd REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE transcript_items (
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (job_id, seq)
  );
  `,
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  ALTER TABLE jobs ADD COLUMN jira_key TEXT;
  `,
  `
  ALTER TABLE jobs ADD COLUMN worktree TEXT;
  `,
  `
  ALTER TABLE jobs ADD COLUMN turn_started_at INTEGER;
  ALTER TABLE jobs ADD COLUMN last_outcome TEXT;
  `,
  `
  CREATE TABLE project_roots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );
  ALTER TABLE projects ADD COLUMN root_id TEXT REFERENCES project_roots(id) ON DELETE SET NULL;
  ALTER TABLE projects ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
  `,
  // Hosts, and \`UNIQUE (host_id, path)\` in place of \`path UNIQUE\`: both tables are rebuilt. Foreign keys are off while
  // migrating (see migrate), so dropping projects does not cascade into jobs.
  `
  CREATE TABLE hosts (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    workspace TEXT NOT NULL,
    agent TEXT,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (kind, workspace, agent)
  );
  CREATE TABLE project_roots_new (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    host_id TEXT REFERENCES hosts(id),
    UNIQUE (host_id, path)
  );
  INSERT INTO project_roots_new (id, name, path, created_at) SELECT id, name, path, created_at FROM project_roots;
  DROP TABLE project_roots;
  ALTER TABLE project_roots_new RENAME TO project_roots;
  CREATE TABLE projects_new (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    root_id TEXT REFERENCES project_roots(id) ON DELETE SET NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    host_id TEXT REFERENCES hosts(id),
    UNIQUE (host_id, path)
  );
  INSERT INTO projects_new (id, name, path, created_at, root_id, hidden)
    SELECT id, name, path, created_at, root_id, hidden FROM projects;
  DROP TABLE projects;
  ALTER TABLE projects_new RENAME TO projects;
  `,
  `
  ALTER TABLE jobs ADD COLUMN model TEXT;
  ALTER TABLE jobs ADD COLUMN effort TEXT;
  ALTER TABLE jobs ADD COLUMN mode TEXT;
  `,
  // Jobs from before modes were stored per job get the mode they ran in: the last chosen one (jobs.lastChoices), else
  // the status bar's old one for all jobs (jobs.approvalMode), else auto. Settings are JSON; anything else is skipped.
  `
  UPDATE jobs SET mode = COALESCE(
    (SELECT json_extract(CASE WHEN json_valid(value) AND json_type(value) = 'object' THEN value END, '$.mode') AS mode
      FROM settings WHERE key = 'jobs.lastChoices' AND mode IN ('auto', 'acceptEdits', 'default', 'plan')),
    (SELECT json_extract(CASE WHEN json_valid(value) THEN value END, '$') AS mode
      FROM settings WHERE key = 'jobs.approvalMode' AND mode IN ('auto', 'acceptEdits', 'default', 'plan')),
    'auto')
  WHERE mode IS NULL;
  `,
  `
  ALTER TABLE jobs ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto';
  UPDATE jobs SET title_source = 'jira' WHERE jira_key IS NOT NULL;
  `,
  // 'general': the hidden project a general chat runs in (a workspace's top, or Loom's own folder).
  `
  ALTER TABLE projects ADD COLUMN role TEXT;
  `,
  // Jobs left on Claude Code's own default model move to Opus, at medium effort unless they had one.
  `
  UPDATE jobs SET model = 'opus', effort = COALESCE(effort, 'medium') WHERE model IS NULL;
  `,
  // What you and Claude said, indexed for Chats' search. chat_messages has ids of its own because transcript_items'
  // rowids may change in a VACUUM. Triggers keep both in step however items are added or their job is deleted.
  `
  CREATE TABLE chat_messages (
    id INTEGER PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    text TEXT NOT NULL
  );
  CREATE INDEX chat_messages_job ON chat_messages (job_id);
  CREATE VIRTUAL TABLE chat_search USING fts5 (
    text, content = 'chat_messages', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2'
  );
  INSERT INTO chat_messages (job_id, text)
    SELECT job_id, text FROM (
      SELECT job_id, seq, json_extract(json, '$.text') AS text FROM transcript_items
        WHERE CASE WHEN json_valid(json) THEN json_extract(json, '$.kind') END IN ('user', 'assistant')
    ) WHERE text <> '' ORDER BY job_id, seq;
  INSERT INTO chat_search (chat_search) VALUES ('rebuild');
  CREATE TRIGGER transcript_items_said AFTER INSERT ON transcript_items
    WHEN json_extract(new.json, '$.kind') IN ('user', 'assistant') AND json_extract(new.json, '$.text') <> ''
  BEGIN
    INSERT INTO chat_messages (job_id, text) VALUES (new.job_id, json_extract(new.json, '$.text'));
  END;
  CREATE TRIGGER chat_messages_added AFTER INSERT ON chat_messages BEGIN
    INSERT INTO chat_search (rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER chat_messages_removed AFTER DELETE ON chat_messages BEGIN
    INSERT INTO chat_search (chat_search, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  `,
  // A turn that finished or failed and that you haven't looked at since.
  `
  ALTER TABLE jobs ADD COLUMN unread INTEGER NOT NULL DEFAULT 0;
  `,
  // Your own servers beside Coder workspaces: any machine has an address, a server its key file and trusted host key.
  `
  ALTER TABLE hosts RENAME COLUMN workspace TO address;
  ALTER TABLE hosts ADD COLUMN identity_file TEXT;
  ALTER TABLE hosts ADD COLUMN host_key TEXT;
  `,
]

export class LoomDatabase {
  readonly db: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()

  constructor(filename: string) {
    this.db = new DatabaseSync(filename)
    // NORMAL is safe with WAL: a power cut can lose the last writes but never corrupts, and commits don't wait for the disk.
    this.db.exec(
      'PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;',
    )
    this.migrate()
  }

  /** A prepared statement, kept for the next call with the same SQL. */
  prepare(sql: string): StatementSync {
    let statement = this.statements.get(sql)
    if (!statement) {
      statement = this.db.prepare(sql)
      this.statements.set(sql, statement)
    }
    return statement
  }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  close(): void {
    this.db.close()
  }

  private migrate(): void {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (row.user_version >= MIGRATIONS.length) return
    // Rebuilding a table means dropping it, which would cascade into its children (projects -> jobs -> transcript).
    // The pragma cannot change inside a transaction, so it is off around the whole run and checked at the end.
    this.db.exec('PRAGMA foreign_keys = OFF')
    try {
      for (let version = row.user_version; version < MIGRATIONS.length; version++) {
        this.transaction(() => {
          this.db.exec(MIGRATIONS[version]!)
          this.db.exec(`PRAGMA user_version = ${version + 1}`)
          const broken = this.db.prepare('PRAGMA foreign_key_check').all()
          if (broken.length > 0) throw new Error(`Migration ${version + 1} left broken foreign keys`)
        })
      }
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON')
    }
  }
}
