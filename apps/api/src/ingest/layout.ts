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

export function itemsToText(raw: TextItem[]): string {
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

  // 2-4. Render each line and decide on paragraph breaks.
  const out: string[] = [];
  let prev: Line | null = null;
  for (const line of lines) {
    if (prev) {
      const gap = prev.y - line.y;
      if (gap > 1.9 * Math.max(prev.fontSize, line.fontSize)) out.push('');
    }
    out.push(renderLine(line));
    prev = line;
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
