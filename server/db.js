import pg from 'pg';
import config from './config.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.db.connectionString,
  ssl: config.db.ssl,
  max: config.db.max,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 8_000,
  application_name: 'eneru-crm'
});

pool.on('error', (error) => {
  console.error('[db] idle client error:', error.message);
});

/** Run a parameterised query and return the pg result. */
export async function query(text, params = []) {
  return pool.query(text, params);
}

/** Run a single-row query, or null. */
export async function queryOne(text, params = []) {
  const { rows } = await pool.query(text, params);
  return rows[0] ?? null;
}

/** Run a transaction against a dedicated client. */
export async function transaction(fn) {
  const client = await pool.connect();
  // `runner` is callable like query(text, params) and also exposes .query.
  const runner = (text, params) => client.query(text, params);
  runner.query = (text, params) => client.query(text, params);
  runner.client = client;
  try {
    await client.query('BEGIN');
    const result = await fn(runner);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* connection is already gone */
    }
    throw error;
  } finally {
    client.release();
  }
}

/** True when the database answers a trivial query. */
export async function ping() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closePool() {
  await pool.end();
}

export default { pool, query, queryOne, transaction, ping, closePool };
