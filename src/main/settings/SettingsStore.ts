import type { LoomDatabase } from '../db/LoomDatabase'

/** Small JSON values by key, for app state that isn't a project or a job. */
export class SettingsStore {
  constructor(private readonly database: LoomDatabase) {}

  get<T>(key: string): T | null {
    const row = this.database.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row ? (JSON.parse(row.value) as T) : null
  }

  set<T>(key: string, value: T): void {
    this.database.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }

  delete(key: string): void {
    this.database.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
  }
}
