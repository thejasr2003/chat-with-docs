import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';

export const app = createApp();

/** Signs up a fresh user and returns an agent that carries their session cookie. */
export async function newUser() {
  const agent = request.agent(app);
  const email = `user-${crypto.randomUUID()}@example.com`;
  const res = await agent.post('/api/auth/signup').send({ email, password: 'correct-horse-1' });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status}`);
  return { agent, email, id: res.body.user.id as string };
}

import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { whenIdle } from '../src/ingest/queue';

export const FIXTURES = path.resolve(import.meta.dirname, '../../../fixtures');
export const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES, name));

/** Uploads a file and waits until background processing has finished. */
export async function uploadAndWait(
  agent: ReturnType<typeof request.agent>,
  name: string,
  bytes: Buffer,
  fields: Record<string, string> = {},
) {
  let req = agent.post('/api/documents').attach('file', bytes, name);
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  const res = await req;
  await whenIdle();
  return res;
}

/** A small PDF with one text line per page. */
export async function makePdf(pages: string[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = pdf.addPage([595, 842]);
    text
      .split('\n')
      .forEach((line, i) => page.drawText(line, { x: 50, y: 780 - i * 16, size: 11, font }));
  }
  return Buffer.from(await pdf.save());
}

/** A PDF page with no text layer (just a drawn box), like a scanned image. */
export async function makeScannedPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  page.drawRectangle({ x: 50, y: 600, width: 300, height: 100 });
  return Buffer.from(await pdf.save());
}
