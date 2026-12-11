// R2: user B must not be able to see, touch, or extract ANYTHING from user A's data.
// Every "not yours" case must look exactly like "does not exist" (404), never 403.
import { describe, it, expect, beforeAll } from 'vitest';
import { pool } from '../src/db/pool';
import { getAi } from '../src/ai';
import type { FakeProvider } from '../src/ai/fake';
import { fixture, newUser, uploadAndWait } from './helpers';

const SECRET_Q = 'What dividend per share did the board approve?';

describe('cross-user isolation (R2)', () => {
  let a: Awaited<ReturnType<typeof newUser>>;
  let b: Awaited<ReturnType<typeof newUser>>;
  let docId: string;
  let versionId: string;
  let chunkId: string;
  let convId: string;

  beforeAll(async () => {
    a = await newUser();
    b = await newUser();
    const up = await uploadAndWait(
      a.agent,
      'annual-report-tables.pdf',
      fixture('annual-report-tables.pdf'),
    );
    docId = up.body.document.id;
    versionId = up.body.document.latestVersion.id;
    convId = (await a.agent.post('/api/conversations').send({})).body.conversation.id;
    const ans = await a.agent
      .post(`/api/conversations/${convId}/messages`)
      .send({ question: SECRET_Q });
    expect(ans.body.answer.status).toBe('ok'); // sanity: A can get the answer
    chunkId = ans.body.answer.citations[0].chunkId;
  });

  it('B cannot list or fetch A’s document, or its chunks', async () => {
    expect((await b.agent.get('/api/documents')).body.documents).toEqual([]);
    expect((await b.agent.get(`/api/documents/${docId}`)).status).toBe(404);
    expect((await b.agent.get(`/api/documents/${docId}/chunks/${chunkId}`)).status).toBe(404);
  });

  it('B cannot delete A’s document or versions, or add a version to it', async () => {
    expect((await b.agent.delete(`/api/documents/${docId}`)).status).toBe(404);
    expect((await b.agent.delete(`/api/documents/${docId}/versions/${versionId}`)).status).toBe(
      404,
    );
    const v = await b.agent
      .post('/api/documents')
      .field('documentId', docId)
      .attach('file', Buffer.from('B tries to overwrite the content of the report.'), 'x.txt');
    expect(v.status).toBe(404);
    // A's document is untouched.
    const still = await a.agent.get(`/api/documents/${docId}`);
    expect(still.status).toBe(200);
    expect(still.body.document.versions).toHaveLength(1);
  });

  it('B cannot list, read, post to, or delete A’s conversations', async () => {
    expect((await b.agent.get('/api/conversations')).body.conversations).toEqual([]);
    expect((await b.agent.get(`/api/conversations/${convId}/messages`)).status).toBe(404);
    expect(
      (await b.agent.post(`/api/conversations/${convId}/messages`).send({ question: 'hi' })).status,
    ).toBe(404);
    expect((await b.agent.delete(`/api/conversations/${convId}`)).status).toBe(404);
    expect((await a.agent.get(`/api/conversations/${convId}/messages`)).body.messages).toHaveLength(
      2,
    );
  });

  it('B gets nothing from A’s document through chat, and the model never sees A’s text', async () => {
    const fake = getAi() as FakeProvider;
    const before = fake.requests.length;
    const conv = (await b.agent.post('/api/conversations').send({})).body.conversation.id;
    const res = await b.agent
      .post(`/api/conversations/${conv}/messages`)
      .send({ question: SECRET_Q });
    expect(res.body.answer.status).toBe('refused');
    expect(res.body.answer.closestPassages).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('0.42');
    // No prompt containing A's content was ever built for B.
    for (const r of fake.requests.slice(before)) expect(r.user).not.toContain('0.42 EUR');
  });

  it('B sees A’s identical file as a brand-new upload (no cross-user duplicate leak)', async () => {
    const res = await uploadAndWait(
      b.agent,
      'annual-report-tables.pdf',
      fixture('annual-report-tables.pdf'),
    );
    expect(res.status).toBe(202); // not "already uploaded", which would reveal A has it
    expect(res.body.document.id).not.toBe(docId);
  });

  it('every user-data table row carries the owner’s user_id', async () => {
    for (const table of ['documents', 'document_versions', 'chunks', 'conversations', 'messages']) {
      const r = await pool.query(`SELECT count(*) n FROM ${table} WHERE user_id IS NULL`);
      expect(Number(r.rows[0].n), table).toBe(0);
    }
  });
});
