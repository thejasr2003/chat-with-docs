import { describe, it, expect } from 'vitest';
import { REDACTED_MESSAGE } from '@cwd/shared';
import { pool } from '../src/db/pool';
import { fixture, makePdf, newUser, uploadAndWait } from './helpers';

async function rowCounts(documentId: string) {
  const q = async (sql: string) => Number((await pool.query(sql, [documentId])).rows[0].n);
  return {
    documents: await q(`SELECT count(*) n FROM documents WHERE id = $1`),
    versions: await q(`SELECT count(*) n FROM document_versions WHERE document_id = $1`),
    chunks: await q(`SELECT count(*) n FROM chunks WHERE document_id = $1`),
    sources: await q(`SELECT count(*) n FROM message_sources WHERE document_id = $1`),
  };
}

const Q = 'What dividend per share did the board approve?';

describe('delete means gone (R6)', () => {
  it('deleting a document removes every row, file bytes and embeddings, and redacts answers that used it', async () => {
    const { agent } = await newUser();
    const up = await uploadAndWait(
      agent,
      'annual-report-tables.pdf',
      fixture('annual-report-tables.pdf'),
    );
    const docId = up.body.document.id;
    const conv = (await agent.post('/api/conversations').send({})).body.conversation;
    const asked = await agent.post(`/api/conversations/${conv.id}/messages`).send({ question: Q });
    expect(asked.body.answer.status).toBe('ok');
    const chunkId = asked.body.answer.citations[0].chunkId;

    const before = await rowCounts(docId);
    expect(before.chunks).toBeGreaterThan(0);

    expect((await agent.delete(`/api/documents/${docId}`)).status).toBe(204);

    expect(await rowCounts(docId)).toEqual({ documents: 0, versions: 0, chunks: 0, sources: 0 });
    expect((await agent.get(`/api/documents/${docId}`)).status).toBe(404);
    expect((await agent.get(`/api/documents/${docId}/chunks/${chunkId}`)).status).toBe(404);

    // The old answer no longer shows any of the document's text.
    const msgs = (await agent.get(`/api/conversations/${conv.id}/messages`)).body.messages;
    const old = msgs.find((m: { role: string }) => m.role === 'assistant');
    expect(old).toMatchObject({
      status: 'redacted',
      content: REDACTED_MESSAGE,
      citations: [],
      closestPassages: [],
    });
    expect(JSON.stringify(msgs)).not.toContain('0.42');

    // Chat can no longer retrieve it.
    const again = await agent.post(`/api/conversations/${conv.id}/messages`).send({ question: Q });
    expect(again.body.answer.status).toBe('refused');
    expect(again.body.answer.closestPassages).toEqual([]);
  });

  it('redacts refusals that suggested passages from the deleted document', async () => {
    const { agent } = await newUser();
    const up = await uploadAndWait(
      agent,
      'annual-report-tables.pdf',
      fixture('annual-report-tables.pdf'),
    );
    const conv = (await agent.post('/api/conversations').send({})).body.conversation;
    // Strong keyword match, but the (fake) model says it cannot answer -> refusal with passages.
    const { getAi } = await import('../src/ai');
    const fake = getAi() as import('../src/ai/fake').FakeProvider;
    fake.answerOverride = () => ({ answerable: false, answer: '', citations: [] });
    const r = await agent.post(`/api/conversations/${conv.id}/messages`).send({ question: Q });
    fake.answerOverride = null;
    expect(r.body.answer.status).toBe('refused');
    expect(r.body.answer.closestPassages.length).toBeGreaterThan(0);

    await agent.delete(`/api/documents/${up.body.document.id}`);
    const msgs = (await agent.get(`/api/conversations/${conv.id}/messages`)).body.messages;
    expect(msgs.find((m: { role: string }) => m.role === 'assistant').status).toBe('redacted');
  });

  it('deletes an old version and its chunks, redacts answers citing it, keeps the active one', async () => {
    const { agent } = await newUser();
    const v1 = await uploadAndWait(
      agent,
      'returns.pdf',
      await makePdf([
        'Customers may request a refund. The refund window is 14 days from delivery.',
      ]),
    );
    const docId = v1.body.document.id;
    const conv = (await agent.post('/api/conversations').send({})).body.conversation;
    const a1 = await agent
      .post(`/api/conversations/${conv.id}/messages`)
      .send({ question: 'How many days is the refund window?' });
    expect(a1.body.answer.citations[0].versionNo).toBe(1);

    await uploadAndWait(
      agent,
      'returns.pdf',
      await makePdf([
        'Customers may request a refund. The refund window is 30 days from delivery.',
      ]),
      { documentId: docId },
    );
    const doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    const [active, old] = doc.versions;

    expect((await agent.delete(`/api/documents/${docId}/versions/${active.id}`)).status).toBe(409);
    expect((await agent.delete(`/api/documents/${docId}/versions/${old.id}`)).status).toBe(204);

    const left = await pool.query(`SELECT count(*) n FROM chunks WHERE version_id = $1`, [old.id]);
    expect(Number(left.rows[0].n)).toBe(0);
    const after = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(after.versions).toHaveLength(1);
    expect(after.activeVersion.versionNo).toBe(2);

    const msgs = (await agent.get(`/api/conversations/${conv.id}/messages`)).body.messages;
    expect(msgs.find((m: { role: string }) => m.role === 'assistant').status).toBe('redacted');
  });

  it('deleting the account removes everything and ends the session', async () => {
    const { agent, id: userId } = await newUser();
    await uploadAndWait(agent, 'annual-report-tables.pdf', fixture('annual-report-tables.pdf'));
    const conv = (await agent.post('/api/conversations').send({})).body.conversation;
    await agent.post(`/api/conversations/${conv.id}/messages`).send({ question: Q });

    expect((await agent.delete('/api/account').send({ password: 'wrong-password' })).status).toBe(
      403,
    );
    expect((await agent.delete('/api/account').send({ password: 'correct-horse-1' })).status).toBe(
      204,
    );

    for (const table of [
      'users',
      'documents',
      'document_versions',
      'chunks',
      'conversations',
      'messages',
    ]) {
      const col = table === 'users' ? 'id' : 'user_id';
      const r = await pool.query(`SELECT count(*) n FROM ${table} WHERE ${col} = $1`, [userId]);
      expect(Number(r.rows[0].n), table).toBe(0);
    }
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('deleting a conversation removes its messages', async () => {
    const { agent, id: userId } = await newUser();
    const conv = (await agent.post('/api/conversations').send({})).body.conversation;
    await agent
      .post(`/api/conversations/${conv.id}/messages`)
      .send({ question: 'anything at all?' });
    expect((await agent.delete(`/api/conversations/${conv.id}`)).status).toBe(204);
    const r = await pool.query(`SELECT count(*) n FROM messages WHERE user_id = $1`, [userId]);
    expect(Number(r.rows[0].n)).toBe(0);
  });
});
