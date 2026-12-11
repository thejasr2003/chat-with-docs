// Rebuilds readable text from positioned PDF text items (R4).
// pdf.js gives us loose fragments with x/y coordinates, not lines or tables. We:
//   1. group fragments into lines by y position (small tolerance),
//   2. sort each line left to right and join with spacing based on the gap,
//   3. treat a line with 3+ widely separated cells as a table row and join cells with " | ",
//   4. insert a blank line where the vertical gap is large (paragraph break).
// Every table row stays on ONE line, so the chunker can never split a row in half.

export interface TextItem {
  str: string;
  x: number;
  y: number; // PDF space: origin bottom-left, so larger y = higher on the page
  width: number;
  fontSize: number;
}

interface Line {
  y: number;
  fontSize: number;
  items: TextItem[];
}

const CELL_GAP_EM = 1.8; // gap (in font sizes) that separates table cells
const WORD_GAP_EM = 0.15; // smaller gaps are inside a word

export function itemsToText(raw: TextItem[], prose = false): string {
  const items = raw.filter((i) => i.str.trim().length > 0);
  if (items.length === 0) return '';

  // 1. Group into lines, top of page first.
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const item of items) {
    const tolerance = Math.max(2, 0.45 * (item.fontSize || 10));
    const line = lines.find((l) => Math.abs(l.y - item.y) <= tolerance);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, fontSize: item.fontSize || 10, items: [item] });
  }
  lines.sort((a, b) => b.y - a.y);

  // 2. Split into blocks at paragraph breaks (large vertical gaps).
  const blocks: Line[][] = [];
  let prev: Line | null = null;
  for (const line of lines) {
    const isBreak = prev && prev.y - line.y > 1.9 * Math.max(prev.fontSize, line.fontSize);
    if (!prev || isBreak) blocks.push([]);
    blocks.at(-1)!.push(line);
    prev = line;
  }

  // 3. Render each block: side-by-side text columns one column at a time, otherwise line by line.
  const out = blocks.map((block) => {
    const columns = proseColumns(block);
    if (columns) return columns.map((col) => itemsToText(col, true)).join('\n\n');
    // Inside a narrow text column, wrapped lines are one paragraph: rejoin them into sentences.
    if (prose) return joinWrapped(block.map(renderLine));
    return block.map(renderLine).join('\n');
  });
  return out
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Side-by-side boxes of prose (cards, multi-column pages, common in web pages saved as PDF)
 * must be read one column at a time; reading across would interleave unrelated sentences.
 * Real tables must be read across, row by row. The difference: table cells in a row share a
 * baseline, while independent columns of wrapped text drift onto different baselines.
 * Returns the items of each column (left to right), or null when the block should be read across.
 */
function proseColumns(block: Line[]): TextItem[][] | null {
  if (block.length < 3) return null;
  const items = block.flatMap((l) => l.items);
  const em = median(items.map((i) => i.fontSize || 10));

  // Columns = x ranges separated by a gutter that no item crosses.
  const spans = items
    .map((i) => ({ start: i.x, end: i.x + i.width }))
    .sort((a, b) => a.start - b.start);
  const cols: { start: number; end: number }[] = [];
  for (const s of spans) {
    const last = cols.at(-1);
    if (last && s.start - last.end < CELL_GAP_EM * em) last.end = Math.max(last.end, s.end);
    else cols.push({ ...s });
  }
  if (cols.length < 2) return null;

  const byCol = cols.map((c) => items.filter((i) => i.x >= c.start && i.x <= c.end));
  // Count baselines exactly (1.5 pt tolerance); small text (superscripts) is ignored.
  const baselines = (list: TextItem[]) => {
    const ys: number[] = [];
    for (const i of list) {
      if ((i.fontSize || 10) < 0.8 * em) continue;
      if (!ys.some((y) => Math.abs(y - i.y) <= 1.5)) ys.push(i.y);
    }
    return ys.length;
  };
  const allBaselines = baselines(items);
  const tallestColumn = Math.max(...byCol.map(baselines));
  // Aligned (table): about one baseline per row. Staggered (prose columns): many more.
  return allBaselines > 1.25 * tallestColumn ? byCol : null;
}

/** Joins wrapped lines with spaces; "6-" + "month" becomes "6-month". */
function joinWrapped(lines: string[]): string {
  return lines.reduce((acc, line) =>
    /[A-Za-z0-9]-$/.test(acc) && /^[a-z]/.test(line) ? acc + line : `${acc} ${line}`,
  );
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 10;
}

function renderLine(line: Line): string {
  const items = [...line.items].sort((a, b) => a.x - b.x);
  const cells: string[] = [];
  let current = '';
  let prevEnd: number | null = null;
  for (const it of items) {
    const em = it.fontSize || line.fontSize || 10;
    const gap = prevEnd === null ? 0 : it.x - prevEnd;
    if (prevEnd !== null && gap > CELL_GAP_EM * em) {
      cells.push(current.trim());
      current = '';
    } else if (prevEnd !== null && gap > WORD_GAP_EM * em && !current.endsWith(' ')) {
      current += ' ';
    }
    current += it.str;
    prevEnd = it.x + it.width;
  }
  cells.push(current.trim());
  const nonEmpty = cells.filter(Boolean);
  // 3+ separated cells on one baseline = a table row. Two cells is usually a label/value pair.
  if (nonEmpty.length >= 3) return `| ${nonEmpty.join(' | ')} |`;
  return nonEmpty.join('   ').replace(/[ \t]+/g, (s) => (s.length > 3 ? '   ' : s));
}
