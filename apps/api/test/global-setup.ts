// Creates a throwaway Postgres schema for this test run, migrates it, and drops it afterwards.
// Tests therefore never touch real user data and leave nothing behind.
import crypto from 'node:crypto';
import type { TestProject } from 'vitest/node';

const STALE_AFTER_SECONDS = 3600;

export default async function setup(project: TestProject) {
  // The creation time is part of the name, so leftovers from interrupted runs are easy to spot.
  const now = Math.floor(Date.now() / 1000);
  const schema = `test_${now}_${crypto.randomBytes(3).toString('hex')}`;
  process.env.DB_SCHEMA = schema;
  process.env.NODE_ENV = 'test';
  project.provide('dbSchema', schema);

  const { pool } = await import('../src/db/pool');
  const { runMigrations } = await import('../src/db/migrate');

  // Drop schemas from earlier runs that never reached teardown (e.g. Ctrl+C). Only old ones,
  // so a run happening in parallel is never disturbed.
  const existing = await pool.query<{ nspname: string }>(
    `SELECT nspname FROM pg_namespace WHERE nspname LIKE 'test\\_%'`,
  );
  for (const { nspname } of existing.rows) {
    const created = Number(nspname.split('_')[1]);
    if (!Number.isFinite(created) || now - created > STALE_AFTER_SECONDS) {
      await pool.query(`DROP SCHEMA IF EXISTS ${nspname} CASCADE`);
    }
  }

  await pool.query(`CREATE SCHEMA ${schema}`);
  await runMigrations(pool);

  return async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.end();
  };
}

declare module 'vitest' {
  export interface ProvidedContext {
    dbSchema: string;
  }
}
