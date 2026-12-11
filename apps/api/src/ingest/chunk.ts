// Splits page text into overlapping chunks for retrieval (R4).
// Rules: chunks never cross pages (so every citation has one exact page), never split a line
// (so a table row is never cut in half), and prefer paragraph boundaries. When a chunk starts
// in the middle of a table, the table's header row is repeated so the numbers keep their meaning.

export interface Chunk {
  page: number;
  content: string;
  isOcr: boolean;
}

// ~4 characters per token for English text: 800 tokens ≈ 3200 chars, 120 tokens ≈ 480 chars.
export const TARGET_CHARS = 3200;
export const OVERLAP_CHARS = 480;

const isTableRow = (line: string) => line.startsWith('|') && line.endsWith('|');

export function chunkPage(page: number, text: string, isOcr: boolean): Chunk[] {
  const lines = splitLongLines(text.split('\n'));
  const chunks: Chunk[] = [];
  let current: string[] = [];
  let size = 0;
  let tableHeader: string | null = null; // first row of the table we are currently inside

  const flush = () => {
    const content = current.join('\n').trim();
    if (content) chunks.push({ page, content, isOcr });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    // Track the header of the current table: the first row after a non-table line.
    if (isTableRow(line)) {
      if (i === 0 || !isTableRow(lines[i - 1]!)) tableHeader = line;
    } else if (line.trim() !== '') {
      tableHeader = null;
    }

    // Prefer to break at a paragraph boundary once we are past ~70% of the target.
    const atParagraphBreak = line.trim() === '' && size > TARGET_CHARS * 0.7;
    if (size + line.length + 1 > TARGET_CHARS || atParagraphBreak) {
      flush();
      const overlap = takeOverlap(current);
      current = [];
      // Repeat the table header if the new chunk starts inside a table and the overlap lacks it.
      if (
        tableHeader &&
        isTableRow(line) &&
        line !== tableHeader &&
        !overlap.includes(tableHeader)
      ) {
        current.push(tableHeader);
      }
      current.push(...overlap);
      size = current.reduce((s, l) => s + l.length + 1, 0);
      if (atParagraphBreak) continue;
    }
    current.push(line);
    size += line.length + 1;
  }
  flush();
  return dedupeTail(chunks);
}

/** Last few lines of the previous chunk, up to the overlap budget, for context continuity. */
function takeOverlap(lines: string[]): string[] {
  const out: string[] = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (size + l.length > OVERLAP_CHARS) break;
    out.unshift(l);
    size += l.length + 1;
  }
  return out;
}

/** A single line longer than the target (e.g. a text file without line breaks) is split by sentence. */
function splitLongLines(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (line.length <= TARGET_CHARS * 0.8) {
      out.push(line);
      continue;
    }
    let buf = '';
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      if (buf && buf.length + sentence.length > TARGET_CHARS * 0.5) {
        out.push(buf);
        buf = '';
      }
      // A "sentence" that is itself enormous gets cut at a word boundary.
      let s = sentence;
      while (s.length > TARGET_CHARS * 0.8) {
        const cut = s.lastIndexOf(' ', TARGET_CHARS * 0.5);
        const at = cut > 0 ? cut : TARGET_CHARS * 0.5;
        out.push(s.slice(0, at));
        s = s.slice(at).trimStart();
      }
      buf = buf ? `${buf} ${s}` : s;
    }
    if (buf) out.push(buf);
  }
  return out;
}

/** Drops a final chunk that is entirely contained in the previous one (pure overlap). */
function dedupeTail(chunks: Chunk[]): Chunk[] {
  const last = chunks.at(-1);
  const prev = chunks.at(-2);
  if (last && prev && prev.content.includes(last.content)) chunks.pop();
  return chunks;
}

/** Text that gets embedded: the title and page give the vector context the raw chunk lacks. */
export function embeddingText(title: string, page: number, content: string, isPdf: boolean) {
  return `${title}${isPdf ? ` — page ${page}` : ''}:\n${content}`;
}
