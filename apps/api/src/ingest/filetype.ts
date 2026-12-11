// Decide what a file really is from its bytes, not its name (an .exe renamed .pdf is rejected).
import { TextDecoder } from 'node:util';

// Byte-order mark some editors put at the start of UTF-8 files.
export const BOM_RE = new RegExp('^\\uFEFF');

export type FileKind =
  { mime: 'application/pdf' } | { mime: 'text/plain' | 'text/markdown'; text: string };

const PDF_MAGIC = Buffer.from('%PDF-');

export function detectFileKind(buf: Buffer, filename: string): FileKind | null {
  // The PDF header may be preceded by a little junk; the spec allows it within the first 1 KB.
  if (buf.subarray(0, 1024).includes(PDF_MAGIC)) return { mime: 'application/pdf' };

  const ext = filename.toLowerCase().split('.').pop();
  if (ext !== 'txt' && ext !== 'md' && ext !== 'markdown') return null;
  // Text files must be valid UTF-8 and contain no NUL bytes (which would indicate binary data).
  if (buf.includes(0)) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(BOM_RE, '');
    return { mime: ext === 'txt' ? 'text/plain' : 'text/markdown', text };
  } catch {
    return null;
  }
}
