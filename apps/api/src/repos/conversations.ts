// Conversations and messages repository. userId first, filtered in every statement (R2).
import type {
  ChatMessage,
  Citation,
  ClosestPassage,
  Conversation,
  MessageStatus,
} from '@cwd/shared';
import { pool, withTx } from '../db/pool';

export async function listConversations(userId: string): Promise<Conversation[]> {
  const r = await pool.query(
    `SELECT id, title, created_at FROM conversations WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return r.rows.map((x) => ({ id: x.id, title: x.title, createdAt: x.created_at.toISOString() }));
}

export async function createConversation(userId: string, title: string): Promise<Conversation> {
  const r = await pool.query(
    `INSERT INTO conversations(user_id, title) VALUES ($1, $2) RETURNING id, title, created_at`,
    [userId, title],
  );
  const x = r.rows[0];
  return { id: x.id, title: x.title, createdAt: x.created_at.toISOString() };
}

export async function conversationExists(userId: string, conversationId: string) {
  const r = await pool.query(`SELECT 1 FROM conversations WHERE id = $1 AND user_id = $2`, [
    conversationId,
    userId,
  ]);
  return (r.rowCount ?? 0) > 0;
}

export async function renameIfUntitled(userId: string, conversationId: string, title: string) {
  await pool.query(
    `UPDATE conversations SET title = $3 WHERE id = $1 AND user_id = $2 AND title = 'New chat'`,
    [conversationId, userId, title],
  );
}

export async function deleteConversation(userId: string, conversationId: string) {
  const r = await pool.query(`DELETE FROM conversations WHERE id = $1 AND user_id = $2`, [
    conversationId,
    userId,
  ]);
  return (r.rowCount ?? 0) > 0;
}

function toMessage(x: {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  closest: ClosestPassage[];
  status: MessageStatus;
  created_at: Date;
}): ChatMessage {
  return {
    id: x.id,
    role: x.role,
    content: x.content,
    citations: x.citations ?? [],
    closestPassages: x.closest ?? [],
    status: x.status,
    createdAt: x.created_at.toISOString(),
  };
}

export async function listMessages(userId: string, conversationId: string): Promise<ChatMessage[]> {
  const r = await pool.query(
    `SELECT m.id, m.role, m.content, m.citations, m.closest, m.status, m.created_at
     FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.user_id = $1 AND c.user_id = $1 AND m.conversation_id = $2
     ORDER BY m.created_at, m.role DESC`,
    [userId, conversationId],
  );
  return r.rows.map(toMessage);
}

/**
 * Stores the question and its answer together. message_sources records every document whose
 * text the answer exposed (cited quotes OR suggested passages), so deleting that document later
 * can find and redact this answer (R6).
 */
export async function saveExchange(
  userId: string,
  conversationId: string,
  question: string,
  answer: {
    content: string;
    status: MessageStatus;
    citations: Citation[];
    closestPassages: ClosestPassage[];
  },
) {
  return withTx(async (db) => {
    const q = await db.query(
      `INSERT INTO messages(conversation_id, user_id, role, content, status)
       VALUES ($1, $2, 'user', $3, 'ok')
       RETURNING id, role, content, citations, closest, status, created_at`,
      [conversationId, userId, question],
    );
    // created_at + 1ms keeps the order stable even within one transaction (same now()).
    const a = await db.query(
      `INSERT INTO messages(conversation_id, user_id, role, content, citations, closest, status, created_at)
       VALUES ($1, $2, 'assistant', $3, $4, $5, $6, now() + interval '1 millisecond')
       RETURNING id, role, content, citations, closest, status, created_at`,
      [
        conversationId,
        userId,
        answer.content,
        JSON.stringify(answer.citations),
        JSON.stringify(answer.closestPassages),
        answer.status,
      ],
    );
    const docIds = new Set([
      ...answer.citations.map((c) => c.documentId),
      ...answer.closestPassages.map((p) => p.documentId),
    ]);
    if (docIds.size > 0) {
      await db.query(
        `INSERT INTO message_sources(message_id, document_id)
         SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
        [a.rows[0].id, [...docIds]],
      );
    }
    return { question: toMessage(q.rows[0]), answer: toMessage(a.rows[0]) };
  });
}

/**
 * The user's own last few questions in this conversation, oldest first. Used only to resolve
 * follow-ups ("and the South region?"); answers are deliberately not included, so no document
 * text reaches the understand step.
 */
export async function recentQuestions(userId: string, conversationId: string, limit = 4) {
  const r = await pool.query<{ content: string }>(
    `SELECT content FROM (
       SELECT content, created_at FROM messages
       WHERE user_id = $1 AND conversation_id = $2 AND role = 'user'
       ORDER BY created_at DESC LIMIT $3
     ) q ORDER BY created_at`,
    [userId, conversationId, limit],
  );
  return r.rows.map((x) => x.content);
}
