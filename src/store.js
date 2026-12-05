import { DatabaseSync } from 'node:sqlite';
import { repository } from './repository.js';

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS papers (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      content TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS papers_by_status ON papers(status);
    CREATE TABLE IF NOT EXISTS paper_media (
      paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      bytes BLOB NOT NULL,
      PRIMARY KEY (paper_id, id)
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      paper_id TEXT NOT NULL REFERENCES papers(id),
      token_hash TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      deadline_at INTEGER NOT NULL,
      submitted_at INTEGER,
      responses TEXT NOT NULL DEFAULT '{}',
      result TEXT
    );
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(attempts)').all().map((column) => column.name);
    if (!columns.includes('violation_ids')) {
      db.exec("ALTER TABLE attempts ADD COLUMN violation_ids TEXT NOT NULL DEFAULT '[]'");
    }
    if (!columns.includes('completion_reason')) {
      db.exec('ALTER TABLE attempts ADD COLUMN completion_reason TEXT');
    }
    if (!columns.includes('revision')) {
      db.exec('ALTER TABLE attempts ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  function execute(sql, args = []) {
    const statement = db.prepare(sql);
    if (statement.columns().length) return { rows: statement.all(...args) };
    return { rowCount: Number(statement.run(...args).changes) };
  }

  let queue = Promise.resolve();
  function enqueue(operation) {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  }

  // Keep async transaction steps exclusive on this SQLite connection.
  const scoped = repository(execute);
  return {
    ...repository((sql, args) => enqueue(() => execute(sql, args))),
    transaction: (operation) => enqueue(async () => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await operation(scoped);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }),
    close: () => enqueue(() => db.close())
  };
}
