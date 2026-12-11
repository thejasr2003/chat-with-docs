// PDF reading: per-page text with layout (unpdf / pdf.js), plus single-page export for OCR.
import { extractTextItems, getDocumentProxy } from 'unpdf';
import { PDFDocument } from 'pdf-lib';
import { itemsToText } from './layout';

export interface PageText {
  page: number; // 1-based
  text: string;
}

export async function extractPdfPages(bytes: Uint8Array): Promise<PageText[]> {
  // pdf.js may detach the buffer it is given, so hand it a copy.
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const { items } = await extractTextItems(doc);
    return items.map((pageItems, i) => ({ page: i + 1, text: itemsToText(pageItems) }));
  } finally {
    // Frees pdf.js worker memory for this document.
    await doc.loadingTask.destroy();
  }
}

/** Copies one page into its own small PDF, so only that page is sent for OCR. */
export async function singlePagePdf(bytes: Uint8Array, page: number): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const [copied] = await out.copyPages(src, [page - 1]);
  out.addPage(copied!);
  return out.save();
}
