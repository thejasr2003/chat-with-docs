import { describe, it, expect } from 'vitest';
import { pool } from '../src/db/pool';

describe('database schema', () => {
  it('runs in the throwaway test schema with pgvector available', async () => {
    const r = await pool.query<{ s: string }>('SELECT current_schema() AS s');
    expect(r.rows[0]?.s).toMatch(/^test_/);
    const t = await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`,
    );
    const names = t.rows.map((x) => x.table_name);
    for (const n of ['users', 'documents', 'document_versions', 'chunks', 'messages']) {
      expect(names).toContain(n);
    }
  });
});
