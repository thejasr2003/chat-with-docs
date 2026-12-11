// Finds where a (verified) quote sits inside the chunk text, so the source panel can highlight
// it. Uses the same normalisation as the server's verifier (case, quotes, dashes, table pipes,
// whitespace) but maps matches back to positions in the ORIGINAL text.

function normChar(c: string): string {
  const lower = c.toLowerCase();
  if ('‘’‛′'.includes(c)) return "'";
  if ('“”‟″'.includes(c)) return '"';
  if (/[‐-―−]/.test(c)) return '-';
  if (/[|*_`#\s]/.test(c)) return ' ';
  return lower;
}

function normalise(text: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = normChar(text[i]!);
    if (c === ' ' && (norm.length === 0 || norm.endsWith(' '))) continue;
    norm += c;
    map.push(i);
  }
  return { norm, map };
}

export type Range = [start: number, end: number];

export function findQuote(content: string, quote: string): Range[] {
  const { norm, map } = normalise(content);
  const ranges: Range[] = [];
  let from = 0;
  for (const part of quote.split(/\.{3}|…/)) {
    const p = normalise(part)
      .norm.trim()
      .replace(/^["']+|["']+$/g, '')
      .trim();
    if (!p) continue;
    const at = norm.indexOf(p, from);
    if (at < 0) return [];
    ranges.push([map[at]!, map[at + p.length - 1]! + 1]);
    from = at + p.length;
  }
  return ranges;
}
