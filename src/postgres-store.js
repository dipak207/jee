import pg from 'pg';
import { repository } from './repository.js';

const options = {
  schema: 'jee_mock.',
  order: "(content::jsonb ->> 'createdAt')::bigint DESC, id DESC"
};

function executor(connection) {
  return (sql, args = []) => {
    let position = 0;
    return connection.query(sql.replace(/\?/g, () => `$${++position}`), args);
  };
}

async function inTransaction(pool, operation) {
  const connection = await pool.connect();
  let rollbackError;
  try {
    await connection.query('BEGIN');
    const value = await operation(connection);
    await connection.query('COMMIT');
    return value;
  } catch (error) {
    try {
      await connection.query('ROLLBACK');
    } catch (failure) {
      rollbackError = failure;
    }
    throw error;
  } finally {
    connection.release(rollbackError);
  }
}

export async function openPostgresStore(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 15_000 });
  pool.on('error', (error) => console.error('Idle PostgreSQL connection failed.', error.code ?? ''));

  try {
    await inTransaction(pool, async (connection) => {
      // Serialize schema setup when two deployments overlap.
      await connection.query('SELECT pg_advisory_xact_lock(20270701)');
      await connection.query(`
        CREATE SCHEMA IF NOT EXISTS jee_mock;
        CREATE TABLE IF NOT EXISTS jee_mock.papers (
          id TEXT PRIMARY KEY,
          status TEXT NOT NULL,
          content TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS papers_by_status ON jee_mock.papers(status);
        CREATE TABLE IF NOT EXISTS jee_mock.paper_media (
          paper_id TEXT NOT NULL REFERENCES jee_mock.papers(id) ON DELETE CASCADE,
          id TEXT NOT NULL,
          bytes BYTEA NOT NULL,
          PRIMARY KEY (paper_id, id)
        );
        CREATE TABLE IF NOT EXISTS jee_mock.attempts (
          id TEXT PRIMARY KEY,
          paper_id TEXT NOT NULL REFERENCES jee_mock.papers(id),
          token_hash TEXT NOT NULL,
          started_at BIGINT NOT NULL,
          deadline_at BIGINT NOT NULL,
          submitted_at BIGINT,
          responses TEXT NOT NULL DEFAULT '{}',
          result TEXT,
          violation_ids TEXT NOT NULL DEFAULT '[]',
          completion_reason TEXT,
          revision INTEGER NOT NULL DEFAULT 0
        );
      `);
    });
  } catch (error) {
    await pool.end();
    throw error;
  }

  return {
    ...repository(executor(pool), options),
    transaction: (operation) => inTransaction(pool, (connection) =>
      operation(repository(executor(connection), { ...options, lock: ' FOR UPDATE' }))),
    close: () => pool.end()
  };
}
