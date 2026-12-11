// Users repository. The only place SQL touches the users table.
import { pool } from '../db/pool';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
}

/** Returns null when the email is already taken (unique violation), instead of throwing. */
export async function createUser(email: string, passwordHash: string) {
  const r = await pool.query<{ id: string; email: string }>(
    `INSERT INTO users(email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, email`,
    [email, passwordHash],
  );
  return r.rows[0] ?? null;
}

export async function findUserByEmail(email: string) {
  const r = await pool.query<UserRow>(
    'SELECT id, email, password_hash FROM users WHERE email = $1',
    [email],
  );
  return r.rows[0] ?? null;
}

export async function findUserById(userId: string) {
  const r = await pool.query<{ id: string; email: string }>(
    'SELECT id, email FROM users WHERE id = $1',
    [userId],
  );
  return r.rows[0] ?? null;
}

/** Deletes the account; ON DELETE CASCADE removes every document, chunk, chat and message (R6). */
export async function deleteUser(userId: string) {
  const r = await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  return (r.rowCount ?? 0) > 0;
}
