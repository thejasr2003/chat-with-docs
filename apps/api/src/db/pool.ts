// One shared connection pool for the whole API.
import pg from 'pg';
import { config } from '../config';

function connectionString() {
  // Tests run in a throwaway schema, chosen with a connection startup option. Neon's pooled
  // endpoint (PgBouncer) does not accept that option, so tests use the direct endpoint.
  // The app itself keeps whatever URL the user configured.
  if (config.DB_SCHEMA) return config.DATABASE_URL.replace('-pooler.', '.');
  return config.DATABASE_URL;
}

export const pool = new pg.Pool({
  connectionString: connectionString(),
  max: 10,
  // public stays on the path so the vector/citext types resolve.
  options: config.DB_SCHEMA ? `-c search_path=${config.DB_SCHEMA},public` : undefined,
});

// A dropped idle connection (e.g. Neon scaling to zero) must not crash the process.
pool.on('error', () => {});

/** Run fn inside a transaction; rolls back on any error. */
export async function withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
