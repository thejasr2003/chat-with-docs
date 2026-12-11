// The ingestion pipeline for one uploaded version:
//   bytes -> pages (pdf.js, or Gemini OCR for scanned pages) -> chunks -> embeddings -> DB
//   -> summary -> activate (atomically replaces the previous version).
// If anything fails, the version is marked failed and the previous version stays active.
import { getAi } from '../ai';
import { mapLimit } from '../ai/retry';
import { log } from '../log';
import {
  activateVersion,
  failVersion,
  getVersionForProcessing,
  insertChunks,
} from '../repos/documents';
import { chunkPage, embeddingText, type Chunk } from './chunk';
import { looksLikeInjection } from './injection';
import { extractPdfPages, singlePagePdf } from './pdf';
import { BOM_RE } from './filetype';
import { summarise } from './summary';

/** An error whose message is safe and useful to show the user. */
export class IngestError extends Error {}

const MIN_TEXT_CHARS = 30; // fewer extractable characters than this = a scanned page
const OCR_CONCURRENCY = 3;
const MAX_PAGES = 500;
const MAX_OCR_PAGES = 50;

interface Page {
  page: number;
  text: string;
  isOcr: boolean;
}

async function readPdf(bytes: Buffer): Promise<Page[]> {
  let extracted;
  try {
    extracted = await extractPdfPages(bytes);
  } catch {
    throw new IngestError('Could not read this PDF. It may be damaged or password-protected.');
  }
  if (extracted.length > MAX_PAGES)
    throw new IngestError(`PDFs are limited to ${MAX_PAGES} pages.`);

  const scanned = extracted.filter((p) => p.text.replace(/\s/g, '').length < MIN_TEXT_CHARS);
  if (scanned.length > MAX_OCR_PAGES) {
    throw new IngestError(
      `This PDF has ${scanned.length} scanned pages; the limit is ${MAX_OCR_PAGES}. Try a text-based PDF.`,
    );
  }
  // Scanned pages: send just that one page to Gemini, a few at a time (rate limits).
  const ocrText = await mapLimit(scanned, OCR_CONCURRENCY, async (p) =>
    getAi().ocrPdfPage(await singlePagePdf(bytes, p.page)),
  );
  const ocrByPage = new Map(scanned.map((p, i) => [p.page, ocrText[i] ?? '']));
  return extracted.map((p) =>
    ocrByPage.has(p.page)
      ? { page: p.page, text: ocrByPage.get(p.page)!.trim(), isOcr: true }
      : { page: p.page, text: p.text, isOcr: false },
  );
}

export async function processVersion(userId: string, versionId: string): Promise<void> {
  const v = await getVersionForProcessing(userId, versionId);
  if (!v) return; // deleted, or already processed
  const started = Date.now();
  try {
    const isPdf = v.mime === 'application/pdf';
    const pages: Page[] = isPdf
      ? await readPdf(v.bytes)
      : [
          {
            page: 1,
            text: v.bytes.toString('utf8').replace(BOM_RE, '').replace(/\r\n?/g, '\n'),
            isOcr: false,
          },
        ];

    const chunks: Chunk[] = pages.flatMap((p) => chunkPage(p.page, p.text, p.isOcr));
    if (chunks.length === 0) throw new IngestError('No readable text was found in this file.');

    const vectors = await getAi().embed(
      chunks.map((c) => embeddingText(v.title, c.page, c.content, isPdf)),
      'document',
    );
    await insertChunks(
      userId,
      v.documentId,
      v.versionId,
      chunks.map((c, i) => ({ ...c, chunkIndex: i, embedding: vectors[i]! })),
    );

    const injectionFlag = looksLikeInjection(pages.map((p) => p.text).join('\n'));
    // A failed summary should not block the document from being searchable.
    const { summary, questions } = await summarise(v.title, chunks).catch((err) => {
      log.warn('summary_failed', { versionId, name: (err as Error).name });
      return { summary: null, questions: [] as string[] };
    });

    await activateVersion(userId, versionId, {
      pageCount: pages.length,
      summary,
      questions,
      injectionFlag,
    });
    log.info('version_ready', {
      versionId,
      pages: pages.length,
      ocrPages: pages.filter((p) => p.isOcr).length,
      chunks: chunks.length,
      ms: Date.now() - started,
    });
  } catch (err) {
    const message =
      err instanceof IngestError
        ? err.message
        : 'Processing failed. Please try uploading the file again.';
    log.error('version_failed', {
      versionId,
      name: (err as Error).name,
      message: (err as Error).message,
    });
    await failVersion(userId, versionId, message).catch(() => {});
  }
}
