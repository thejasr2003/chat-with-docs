// Documents, versions and chunks repository.
// RULE (R2): every exported function takes userId FIRST and every SQL statement filters on it.
// Routes never write SQL themselves, so there is one place to audit for data isolation.
import type pg from 'pg';
import type { ChunkView, DocumentDetail, DocumentSummary, VersionSummary } from '@cwd/shared';
import { pool, withTx } from '../db/pool';

type Db = pg.Pool | pg.PoolClient;

interface VersionRow {
  id: string;
  version_no: number;
  filename: string;
  status: VersionSummary['status'];
  error: string | null;
  is_active: boolean;
  page_count: number | null;
  size_bytes: number;
  created_at: Date;
}

const VERSION_COLS = `id, version_no, filename, status, error, is_active, page_count, size_bytes, created_at`;

function toVersion(r: VersionRow): VersionSummary {
  return {
    id: r.id,
    versionNo: r.version_no,
    filename: r.filename,
    status: r.status,
    error: r.error,
    isActive: r.is_active,
    pageCount: r.page_count,
    sizeBytes: r.size_bytes,
    createdAt: r.created_at.toISOString(),
  };
}

interface DocRow {
  id: string;
  title: string;
  created_at: Date;
  summary: string | null;
  suggested_questions: string[];
  injection_flag: boolean;
  active: VersionRow | null;
  latest: VersionRow | null;
}

function toSummary(r: DocRow): DocumentSummary {
  const fix = (v: VersionRow | null) =>
    v ? toVersion({ ...v, created_at: new Date(v.created_at) }) : null;
  return {
    id: r.id,
    title: r.title,
    createdAt: r.created_at.toISOString(),
    summary: r.summary,
    suggestedQuestions: r.suggested_questions ?? [],
    injectionFlag: r.injection_flag,
    activeVersion: fix(r.active),
    latestVersion: fix(r.latest),
  };
}

// Documents with their active and newest version, as JSON sub-objects (no file bytes!).
const DOC_SELECT = `
  SELECT d.id, d.title, d.created_at, d.summary, d.suggested_questions, d.injection_flag,
    (SELECT to_jsonb(v) FROM (SELECT ${VERSION_COLS} FROM document_versions
       WHERE document_id = d.id AND user_id = d.user_id AND is_active) v) AS active,
    (SELECT to_jsonb(v) FROM (SELECT ${VERSION_COLS} FROM document_versions
       WHERE document_id = d.id AND user_id = d.user_id ORDER BY version_no DESC LIMIT 1) v) AS latest
  FROM documents d`;

export async function listDocuments(userId: string): Promise<DocumentSummary[]> {
  const r = await pool.query<DocRow>(
    `${DOC_SELECT} WHERE d.user_id = $1 ORDER BY d.created_at DESC`,
    [userId],
  );
  return r.rows.map(toSummary);
}

export async function getDocument(
  userId: string,
  documentId: string,
): Promise<DocumentDetail | null> {
  const r = await pool.query<DocRow>(`${DOC_SELECT} WHERE d.user_id = $1 AND d.id = $2`, [
    userId,
    documentId,
  ]);
  const row = r.rows[0];
  if (!row) return null;
  const versions = await pool.query<VersionRow>(
    `SELECT ${VERSION_COLS} FROM document_versions
     WHERE user_id = $1 AND document_id = $2 ORDER BY version_no DESC`,
    [userId, documentId],
  );
  return { ...toSummary(row), versions: versions.rows.map(toVersion) };
}

/** A document whose active (or still-processing) version has exactly these bytes. */
export async function findCurrentVersionBySha(userId: string, sha256: string, documentId?: string) {
  const r = await pool.query<{ document_id: string; title: string }>(
    `SELECT v.document_id, d.title FROM document_versions v JOIN documents d ON d.id = v.document_id
     WHERE v.user_id = $1 AND d.user_id = $1 AND v.sha256 = $2
       AND (v.is_active OR v.status = 'processing')
       AND ($3::uuid IS NULL OR v.document_id = $3)
     LIMIT 1`,
    [userId, sha256, documentId ?? null],
  );
  return r.rows[0] ?? null;
}

export interface NewFile {
  filename: string;
  mime: string;
  sha256: string;
  sizeBytes: number;
  bytes: Buffer;
}

async function insertVersion(
  db: Db,
  userId: string,
  documentId: string,
  versionNo: number,
  f: NewFile,
) {
  const r = await db.query<{ id: string }>(
    `INSERT INTO document_versions
       (document_id, user_id, version_no, filename, mime, sha256, size_bytes, file_bytes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [documentId, userId, versionNo, f.filename, f.mime, f.sha256, f.sizeBytes, f.bytes],
  );
  return r.rows[0]!.id;
}

/**
 * Creates a new document with version 1, unless the user already has a document with the same
 * title and did not say "separate document": then returns that document so the UI can ask
 * "is this a new version of X?" (R3). Check and insert happen under a per-user lock, so two
 * quick uploads of the same file name cannot both become separate documents.
 */
export async function createDocumentWithVersion(
  userId: string,
  title: string,
  f: NewFile,
  opts: { forceNew: boolean },
): Promise<
  { documentId: string; versionId: string } | { possibleMatch: { id: string; title: string } }
> {
  return withTx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [userId]);
    if (!opts.forceNew) {
      const m = await db.query<{ id: string; title: string }>(
        `SELECT id, title FROM documents WHERE user_id = $1 AND lower(title) = lower($2) LIMIT 1`,
        [userId, title],
      );
      if (m.rows[0]) return { possibleMatch: m.rows[0] };
    }
    const d = await db.query<{ id: string }>(
      `INSERT INTO documents(user_id, title) VALUES ($1, $2) RETURNING id`,
      [userId, title],
    );
    const documentId = d.rows[0]!.id;
    const versionId = await insertVersion(db, userId, documentId, 1, f);
    return { documentId, versionId };
  });
}

/** Adds the next version to an owned document. Returns null if the document is not the user's. */
export async function addVersion(userId: string, documentId: string, f: NewFile) {
  return withTx(async (db) => {
    // Lock the document row so two simultaneous uploads cannot both become "v2".
    const d = await db.query(`SELECT id FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`, [
      documentId,
      userId,
    ]);
    if (d.rowCount === 0) return null;
    const n = await db.query<{ next: number }>(
      `SELECT COALESCE(MAX(version_no), 0) + 1 AS next FROM document_versions
       WHERE document_id = $1 AND user_id = $2`,
      [documentId, userId],
    );
    const versionId = await insertVersion(db, userId, documentId, n.rows[0]!.next, f);
    return { documentId, versionId };
  });
}

export interface VersionForProcessing {
  versionId: string;
  documentId: string;
  versionNo: number;
  title: string;
  mime: string;
  bytes: Buffer;
}

export async function getVersionForProcessing(userId: string, versionId: string) {
  const r = await pool.query(
    `SELECT v.id, v.document_id, v.version_no, v.mime, v.file_bytes, d.title
     FROM document_versions v JOIN documents d ON d.id = v.document_id
     WHERE v.user_id = $1 AND d.user_id = $1 AND v.id = $2 AND v.status = 'processing'`,
    [userId, versionId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    versionId: row.id,
    documentId: row.document_id,
    versionNo: row.version_no,
    title: row.title,
    mime: row.mime,
    bytes: row.file_bytes,
  } satisfies VersionForProcessing;
}

export interface ChunkInsert {
  page: number;
  chunkIndex: number;
  content: string;
  isOcr: boolean;
  embedding: number[];
}

/** Bulk insert with unnest(): one round trip per batch instead of one per chunk. */
export async function insertChunks(
  userId: string,
  documentId: string,
  versionId: string,
  chunks: ChunkInsert[],
) {
  const BATCH = 100;
  for (let i = 0; i < chunks.length; i += BATCH) {
    const b = chunks.slice(i, i + BATCH);
    await pool.query(
      `INSERT INTO chunks (version_id, document_id, user_id, page, chunk_index, content, is_ocr, embedding)
       SELECT $1, $2, $3, t.page, t.idx, t.content, t.is_ocr, t.emb::vector
       FROM unnest($4::int[], $5::int[], $6::text[], $7::bool[], $8::text[])
         AS t(page, idx, content, is_ocr, emb)`,
      [
        versionId,
        documentId,
        userId,
        b.map((c) => c.page),
        b.map((c) => c.chunkIndex),
        b.map((c) => c.content),
        b.map((c) => c.isOcr),
        b.map((c) => `[${c.embedding.join(',')}]`),
      ],
    );
  }
}

/**
 * Makes a fully processed version the one answers come from (R3). In ONE transaction:
 * the old active version is switched off and this one switched on, so search never sees
 * zero or two active versions. A version older than the current active one (e.g. v2 finishing
 * after v3) is marked ready but never takes over.
 */
export async function activateVersion(
  userId: string,
  versionId: string,
  info: { pageCount: number; summary: string | null; questions: string[]; injectionFlag: boolean },
) {
  return withTx(async (db) => {
    const v = await db.query<{ document_id: string; version_no: number }>(
      `SELECT document_id, version_no FROM document_versions WHERE id = $1 AND user_id = $2`,
      [versionId, userId],
    );
    const row = v.rows[0];
    if (!row) return false; // deleted while processing
    await db.query(`SELECT id FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`, [
      row.document_id,
      userId,
    ]);
    const active = await db.query<{ version_no: number }>(
      `SELECT version_no FROM document_versions WHERE document_id = $1 AND user_id = $2 AND is_active`,
      [row.document_id, userId],
    );
    const newer = (active.rows[0]?.version_no ?? 0) > row.version_no;
    if (!newer) {
      await db.query(
        `UPDATE document_versions SET is_active = false WHERE document_id = $1 AND user_id = $2 AND is_active`,
        [row.document_id, userId],
      );
    }
    await db.query(
      `UPDATE document_versions SET status = 'ready', error = NULL, page_count = $3, is_active = $4
       WHERE id = $1 AND user_id = $2`,
      [versionId, userId, info.pageCount, !newer],
    );
    if (!newer) {
      // Summary, questions and the injection badge always describe the ACTIVE version.
      await db.query(
        `UPDATE documents SET summary = $3, suggested_questions = $4, injection_flag = $5
         WHERE id = $1 AND user_id = $2`,
        [row.document_id, userId, info.summary, JSON.stringify(info.questions), info.injectionFlag],
      );
    }
    return true;
  });
}

/** Marks processing as failed and removes any partial chunks. The previous version stays active. */
export async function failVersion(userId: string, versionId: string, error: string) {
  await withTx(async (db) => {
    await db.query(`DELETE FROM chunks WHERE version_id = $1 AND user_id = $2`, [
      versionId,
      userId,
    ]);
    await db.query(
      `UPDATE document_versions SET status = 'failed', error = $3 WHERE id = $1 AND user_id = $2`,
      [versionId, userId, error],
    );
  });
}

export async function getChunk(
  userId: string,
  documentId: string,
  chunkId: string,
): Promise<ChunkView | null> {
  const r = await pool.query(
    `SELECT c.id, c.document_id, d.title, c.version_id, v.version_no, c.page, c.content, c.is_ocr, v.mime
     FROM chunks c
     JOIN document_versions v ON v.id = c.version_id
     JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = $1 AND c.document_id = $2 AND c.id = $3`,
    [userId, documentId, chunkId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    documentId: row.document_id,
    documentTitle: row.title,
    versionId: row.version_id,
    versionNo: row.version_no,
    page: row.page,
    content: row.content,
    isOcr: row.is_ocr,
  };
}

/**
 * SYSTEM USE ONLY (startup): versions left in 'processing' by a restart, so they can be resumed.
 * Returns ids only, never content.
 */
export async function listInterruptedVersions() {
  const r = await pool.query<{ user_id: string; id: string }>(
    `SELECT user_id, id FROM document_versions WHERE status = 'processing' ORDER BY created_at`,
  );
  return r.rows.map((x) => ({ userId: x.user_id, versionId: x.id }));
}

// ---------- Deletion (R6) ----------

const REDACT_SQL = `UPDATE messages
  SET content = $2, citations = '[]'::jsonb, closest = '[]'::jsonb, status = 'redacted'
  WHERE user_id = $1 AND role = 'assistant' AND status <> 'redacted'`;

/**
 * Deletes a document completely, in ONE transaction:
 *   1. answers that quoted it or suggested its passages are redacted (via message_sources),
 *   2. the document row is deleted; ON DELETE CASCADE removes every version (including the
 *      original file bytes), every chunk and embedding, and the summary with it.
 * Returns false if the document is not the user's.
 */
export async function deleteDocument(userId: string, documentId: string, redactedText: string) {
  return withTx(async (db) => {
    const d = await db.query(`SELECT id FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`, [
      documentId,
      userId,
    ]);
    if (d.rowCount === 0) return false;
    await db.query(
      `${REDACT_SQL} AND id IN (SELECT message_id FROM message_sources WHERE document_id = $3)`,
      [userId, redactedText, documentId],
    );
    await db.query(
      `DELETE FROM message_sources WHERE document_id = $1
      AND message_id IN (SELECT id FROM messages WHERE user_id = $2)`,
      [documentId, userId],
    );
    await db.query(`DELETE FROM documents WHERE id = $1 AND user_id = $2`, [documentId, userId]);
    return true;
  });
}

export type DeleteVersionResult = 'deleted' | 'not_found' | 'is_active';

/**
 * Deletes one old (inactive) version: its file bytes and chunks go, and answers that cited it
 * are redacted. The active version cannot be deleted this way, because the document would be
 * left with nothing to answer from; delete the whole document instead.
 */
export async function deleteVersion(
  userId: string,
  documentId: string,
  versionId: string,
  redactedText: string,
): Promise<DeleteVersionResult> {
  return withTx(async (db) => {
    const v = await db.query<{ is_active: boolean }>(
      `SELECT is_active FROM document_versions WHERE id = $1 AND document_id = $2 AND user_id = $3 FOR UPDATE`,
      [versionId, documentId, userId],
    );
    const row = v.rows[0];
    if (!row) return 'not_found';
    if (row.is_active) return 'is_active';
    const match = JSON.stringify([{ versionId }]);
    await db.query(`${REDACT_SQL} AND (citations @> $3::jsonb OR closest @> $3::jsonb)`, [
      userId,
      redactedText,
      match,
    ]);
    await db.query(`DELETE FROM document_versions WHERE id = $1 AND user_id = $2`, [
      versionId,
      userId,
    ]);
    return 'deleted';
  });
}
