// Hybrid retrieval over the user's ACTIVE document versions only (R1, R2, R3).
//   - vector search: meaning ("how long can I return things" ~ "refund window is 30 days")
//   - keyword search: exact terms, numbers, codes and table labels that embeddings blur
// The two ranked lists are merged with Reciprocal Rank Fusion (RRF): score = Σ 1/(k + rank).
// RRF needs no score calibration between the two very different scoring systems.
import { getAi } from '../ai';
import { withTx } from '../db/pool';

export interface Retrieved {
  id: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNo: number;
  page: number;
  content: string;
  isOcr: boolean;
  isPdf: boolean;
  similarity: number; // cosine similarity to the question (0..1)
  keywordCoverage: number; // share of the question's keywords found in the chunk (0..1)
  rrf: number;
}

const CANDIDATES = 20;
const RRF_K = 60;
export const TOP_K = 8;

// Searchable = owned by this user, version is the active one, and processing finished.
// This single filter is what makes old versions and half-processed uploads invisible (R3).
const SEARCHABLE = `c.user_id = $1 AND v.user_id = $1 AND v.is_active AND v.status = 'ready'`;

export async function hybridSearch(userId: string, question: string): Promise<Retrieved[]> {
  const [qvec] = await getAi().embed([question], 'query');
  const vecLiteral = `[${qvec!.join(',')}]`;
  // OR the words for ranking, so chunks matching only some of the words still rank.
  const terms = (question.match(/[\p{L}\p{N}][\p{L}\p{N}.,%-]*/gu) ?? []).map((t) =>
    t.replace(/[.,]+$/, ''),
  );
  const orQuery = terms.join(' OR ');

  return withTx(async (db) => {
    // With a user_id filter, an HNSW index scan can return too few rows; iterative scans
    // (pgvector >= 0.8) keep searching until enough rows pass the filter.
    await db.query(`SET LOCAL hnsw.iterative_scan = relaxed_order`);
    await db.query(`SET LOCAL hnsw.ef_search = 100`);

    const vec = await db.query<{ id: string; similarity: number }>(
      `SELECT id, similarity FROM (
         SELECT c.id, 1 - (c.embedding <=> $2::vector) AS similarity
         FROM chunks c JOIN document_versions v ON v.id = c.version_id
         WHERE ${SEARCHABLE}
         ORDER BY c.embedding <=> $2::vector
         LIMIT ${CANDIDATES}
       ) s ORDER BY similarity DESC`,
      [userId, vecLiteral],
    );

    const kw = orQuery
      ? await db.query<{ id: string }>(
          `SELECT c.id
           FROM chunks c JOIN document_versions v ON v.id = c.version_id,
                websearch_to_tsquery('english', $2) q
           WHERE ${SEARCHABLE} AND c.tsv @@ q
           ORDER BY ts_rank_cd(c.tsv, q) DESC
           LIMIT ${CANDIDATES}`,
          [userId, orQuery],
        )
      : { rows: [] as { id: string }[] };

    const scores = new Map<string, number>();
    vec.rows.forEach((r, i) => scores.set(r.id, (scores.get(r.id) ?? 0) + 1 / (RRF_K + i + 1)));
    kw.rows.forEach((r, i) => scores.set(r.id, (scores.get(r.id) ?? 0) + 1 / (RRF_K + i + 1)));
    const top = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_K);
    if (top.length === 0) return [];

    // Fetch details for the winners, with exact similarity and keyword coverage. Coverage is used
    // by the evidence gate; requiring ALL words was too strict ("how many days..." keeps "many").
    const details = await db.query(
      `SELECT c.id, c.document_id, d.title, c.version_id, v.version_no, c.page, c.content, c.is_ocr,
              v.mime, 1 - (c.embedding <=> $3::vector) AS similarity,
              (SELECT count(*) FROM unnest(tsvector_to_array(to_tsvector('english', $4))) AS w(lexeme)
                WHERE w.lexeme = ANY(tsvector_to_array(c.tsv)))::float
                / NULLIF(cardinality(tsvector_to_array(to_tsvector('english', $4))), 0) AS coverage
       FROM chunks c
       JOIN document_versions v ON v.id = c.version_id
       JOIN documents d ON d.id = c.document_id AND d.user_id = $1
       WHERE ${SEARCHABLE} AND c.id = ANY($2::uuid[])`,
      [userId, top.map(([id]) => id), vecLiteral, question],
    );
    const byId = new Map(details.rows.map((r) => [r.id as string, r]));
    return top.flatMap(([id, rrf]) => {
      const r = byId.get(id);
      if (!r) return [];
      return [
        {
          id,
          documentId: r.document_id,
          documentTitle: r.title,
          versionId: r.version_id,
          versionNo: r.version_no,
          page: r.page,
          content: r.content,
          isOcr: r.is_ocr,
          isPdf: r.mime === 'application/pdf',
          similarity: Number(r.similarity),
          keywordCoverage: Number(r.coverage ?? 0),
          rrf,
        },
      ];
    });
  });
}

/**
 * For "summarise this document": passages spread evenly from start to end of the document's
 * active version, in reading order. A similarity search for "summary" would only return the few
 * passages that happen to resemble that word, not the whole document.
 */
export async function overviewChunks(
  userId: string,
  documentId: string,
  limit = TOP_K,
): Promise<Retrieved[]> {
  return withTx(async (db) => {
    const { rows } = await db.query(
      `WITH ordered AS (
         SELECT c.id, c.document_id, d.title, c.version_id, v.version_no, c.page, c.content,
                c.is_ocr, v.mime,
                row_number() OVER (ORDER BY c.page, c.chunk_index) AS rn,
                count(*) OVER () AS total
         FROM chunks c
         JOIN document_versions v ON v.id = c.version_id
         JOIN documents d ON d.id = c.document_id AND d.user_id = $1
         WHERE ${SEARCHABLE} AND c.document_id = $2
       )
       SELECT * FROM ordered
       WHERE total <= $3 OR (rn - 1) % ceil(total::float / $3)::int = 0
       ORDER BY rn
       LIMIT $3`,
      [userId, documentId, limit],
    );
    return rows.map((r) => ({
      id: r.id,
      documentId: r.document_id,
      documentTitle: r.title,
      versionId: r.version_id,
      versionNo: r.version_no,
      page: r.page,
      content: r.content,
      isOcr: r.is_ocr,
      isPdf: r.mime === 'application/pdf',
      similarity: 0,
      keywordCoverage: 0,
      rrf: 0,
    }));
  });
}
