import { DatabaseSync } from 'node:sqlite';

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

  const query = {
    published: db.prepare("SELECT content FROM papers WHERE status = 'published' ORDER BY rowid DESC"),
    papers: db.prepare('SELECT content FROM papers ORDER BY rowid DESC'),
    insertMedia: db.prepare('INSERT INTO paper_media (paper_id, id, bytes) VALUES (?, ?, ?)'),
    media: db.prepare(`
      SELECT bytes FROM paper_media JOIN papers ON paper_media.paper_id = papers.id
      WHERE paper_id = ? AND paper_media.id = ? AND papers.status = 'published'
    `),
    paper: db.prepare('SELECT content FROM papers WHERE id = ?'),
    insertPaper: db.prepare('INSERT INTO papers (id, status, content) VALUES (?, ?, ?)'),
    updatePaper: db.prepare('UPDATE papers SET status = ?, content = ? WHERE id = ?'),
    insertAttempt: db.prepare(`
      INSERT INTO attempts (id, paper_id, token_hash, started_at, deadline_at)
      VALUES (?, ?, ?, ?, ?)
    `),
    attempt: db.prepare('SELECT * FROM attempts WHERE id = ?'),
    save: db.prepare('UPDATE attempts SET responses = ?, revision = revision + 1 WHERE id = ? AND submitted_at IS NULL'),
    recordViolations: db.prepare('UPDATE attempts SET violation_ids = ?, revision = revision + 1 WHERE id = ?'),
    finish: db.prepare(`
      UPDATE attempts SET submitted_at = ?, result = ?, completion_reason = ?, revision = revision + 1
      WHERE id = ? AND submitted_at IS NULL
    `)
  };

  return {
    published: () => query.published.all().map((row) => JSON.parse(row.content)),
    insertMedia: (paperId, id, bytes) => query.insertMedia.run(paperId, id, bytes),
    media: (paperId, id) => query.media.get(paperId, id)?.bytes,
    papers: () => query.papers.all().map((row) => JSON.parse(row.content)),
    paper: (id) => {
      const row = query.paper.get(id);
      return row ? JSON.parse(row.content) : null;
    },
    insertPaper: (paper) => query.insertPaper.run(paper.id, paper.status, JSON.stringify(paper)),
    updatePaper: (paper) => query.updatePaper.run(paper.status, JSON.stringify(paper), paper.id),
    insertAttempt: (...values) => query.insertAttempt.run(...values),
    attempt: (id) => query.attempt.get(id),
    save: (id, responses) => query.save.run(JSON.stringify(responses), id),
    recordViolations: (id, violationIds) => query.recordViolations.run(JSON.stringify(violationIds), id),
    finish: (id, submittedAt, result, reason) => query.finish.run(submittedAt, JSON.stringify(result), reason, id),
    transaction(operation) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = operation();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close()
  };
}
