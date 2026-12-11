import { describe, it, expect } from 'vitest';
import { pool } from '../src/db/pool';
import { getAi } from '../src/ai';
import type { FakeProvider } from '../src/ai/fake';
import { fixture, makePdf, makeScannedPdf, newUser, uploadAndWait } from './helpers';

describe('upload and processing (R4)', () => {
  it('processes a PDF with a table page by page, keeping rows and page numbers', async () => {
    const { agent, id: userId } = await newUser();
    const res = await uploadAndWait(
      agent,
      'annual-report-tables.pdf',
      fixture('annual-report-tables.pdf'),
    );
    expect(res.status).toBe(202);
    const docId = res.body.document.id;

    const doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(doc.activeVersion.status).toBe('ready');
    expect(doc.activeVersion.pageCount).toBe(2);
    expect(doc.summary).toBeTruthy();
    expect(doc.suggestedQuestions.length).toBeGreaterThan(0);

    const chunks = await pool.query(
      `SELECT page, content, embedding IS NOT NULL AS has_vec FROM chunks WHERE user_id = $1 ORDER BY page`,
      [userId],
    );
    const page2 = chunks.rows.find((c) => c.page === 2);
    expect(page2.content).toContain('| Central | 38.7 | 36.1 | -6.7% |');
    expect(chunks.rows.every((c) => c.has_vec)).toBe(true);
  });

  it('sends scanned pages to OCR and marks those chunks', async () => {
    const { agent, id: userId } = await newUser();
    const fake = getAi() as FakeProvider;
    const before = fake.ocrCalls;
    const res = await uploadAndWait(agent, 'scan.pdf', await makeScannedPdf());
    expect(fake.ocrCalls).toBe(before + 1);
    const doc = (await agent.get(`/api/documents/${res.body.document.id}`)).body.document;
    expect(doc.activeVersion.status).toBe('ready');
    const c = await pool.query(`SELECT is_ocr, content FROM chunks WHERE user_id = $1`, [userId]);
    expect(c.rows[0].is_ocr).toBe(true);
  });

  it('accepts text files and rejects files whose bytes do not match', async () => {
    const { agent } = await newUser();
    const ok = await uploadAndWait(
      agent,
      'notes.md',
      Buffer.from('# Notes\n\nThe meeting is on Friday.'),
    );
    expect(ok.status).toBe(202);
    const bad = await agent
      .post('/api/documents')
      .attach('file', Buffer.from('MZ\x90\x00 not a pdf'), 'invoice.pdf');
    expect(bad.status).toBe(415);
    const none = await agent.post('/api/documents');
    expect(none.status).toBe(400);
  });

  it('marks an unreadable PDF as failed with a friendly error', async () => {
    const { agent } = await newUser();
    const res = await uploadAndWait(
      agent,
      'broken.pdf',
      Buffer.from('%PDF-1.7\nthis is not really a pdf'),
    );
    const doc = (await agent.get(`/api/documents/${res.body.document.id}`)).body.document;
    expect(doc.latestVersion.status).toBe('failed');
    expect(doc.latestVersion.error).toMatch(/could not read this pdf/i);
  });

  it('flags documents containing instruction-like text', async () => {
    const { agent } = await newUser();
    const res = await uploadAndWait(agent, 'injection.txt', fixture('injection.txt'));
    const doc = (await agent.get(`/api/documents/${res.body.document.id}`)).body.document;
    expect(doc.injectionFlag).toBe(true);
  });
});

describe('versioning (R3)', () => {
  it('asks before treating a same-named file as a new document, then versions it on request', async () => {
    const { agent, id: userId } = await newUser();
    const v1 = await uploadAndWait(
      agent,
      'policy.pdf',
      await makePdf([
        'Customers may request a refund. The refund window is 14 days from delivery.',
      ]),
    );
    const docId = v1.body.document.id;

    const clash = await agent
      .post('/api/documents')
      .attach(
        'file',
        await makePdf([
          'Customers may request a refund. The refund window is 30 days from delivery.',
        ]),
        'policy.pdf',
      );
    expect(clash.status).toBe(409);
    expect(clash.body.possibleMatch).toEqual({ id: docId, title: 'policy' });

    const v2 = await uploadAndWait(
      agent,
      'policy.pdf',
      await makePdf([
        'Customers may request a refund. The refund window is 30 days from delivery.',
      ]),
      { documentId: docId },
    );
    expect(v2.status).toBe(202);
    const doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(doc.activeVersion.versionNo).toBe(2);
    expect(doc.versions.map((v: { isActive: boolean }) => v.isActive)).toEqual([true, false]);

    // Only v2 chunks are "searchable" (active + ready).
    const active = await pool.query(
      `SELECT c.content FROM chunks c JOIN document_versions v ON v.id = c.version_id
       WHERE c.user_id = $1 AND v.is_active AND v.status = 'ready'`,
      [userId],
    );
    expect(active.rows.map((r) => r.content).join(' ')).toContain('30 days');
    expect(active.rows.map((r) => r.content).join(' ')).not.toContain('14 days');
  });

  it('rejects re-uploading the exact same file', async () => {
    const { agent } = await newUser();
    const bytes = await makePdf([
      'Same content in both uploads, long enough to count as real text.',
    ]);
    const first = await uploadAndWait(agent, 'a.pdf', bytes);
    const again = await agent.post('/api/documents').attach('file', bytes, 'b.pdf');
    expect(again.status).toBe(409);
    expect(again.body.duplicate).toBe(true);
    const asVersion = await agent
      .post('/api/documents')
      .field('documentId', first.body.document.id)
      .attach('file', bytes, 'a.pdf');
    expect(asVersion.status).toBe(409);
  });

  it('keeps the old version active when the new version fails', async () => {
    const { agent } = await newUser();
    const v1 = await uploadAndWait(
      agent,
      'contract.pdf',
      await makePdf(['Original terms of the agreement between both parties apply.']),
    );
    const docId = v1.body.document.id;
    await uploadAndWait(agent, 'contract.pdf', Buffer.from('%PDF-1.7 broken'), {
      documentId: docId,
    });
    const doc = (await agent.get(`/api/documents/${docId}`)).body.document;
    expect(doc.activeVersion.versionNo).toBe(1);
    expect(doc.latestVersion.versionNo).toBe(2);
    expect(doc.latestVersion.status).toBe('failed');
  });

  it('can create a separate document with the same name when asked', async () => {
    const { agent } = await newUser();
    await uploadAndWait(agent, 'notes.txt', Buffer.from('first notes file'));
    const res = await uploadAndWait(agent, 'notes.txt', Buffer.from('second, different notes'), {
      forceNew: 'true',
    });
    expect(res.status).toBe(202);
    expect((await agent.get('/api/documents')).body.documents).toHaveLength(2);
  });
});

describe('concurrent uploads (R3)', () => {
  it('two simultaneous uploads with the same name create one document and one "new version?" prompt', async () => {
    const { agent } = await newUser();
    const [a, b] = await Promise.all([
      agent
        .post('/api/documents')
        .attach(
          'file',
          await makePdf(['First copy of the handbook with enough words to be text.']),
          'handbook.pdf',
        ),
      agent
        .post('/api/documents')
        .attach(
          'file',
          await makePdf(['Second copy of the handbook with different words in it.']),
          'handbook.pdf',
        ),
    ]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    expect((await agent.get('/api/documents')).body.documents).toHaveLength(1);
  });
});
