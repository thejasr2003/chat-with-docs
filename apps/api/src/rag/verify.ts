// Server-side checks on what the model returned (R1). The model's output is a CLAIM; we only
// show it if the evidence checks out. Pure functions, so they are easy to test and explain.

/** Lowercase, unify quotes/dashes, drop table pipes and markdown emphasis, collapse spaces. */
export function normalise(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[|*_`#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True if the quote really appears in the source text. Models sometimes join two fragments with
 * "..."; each fragment must then appear, in order.
 */
export function quoteIsInSource(quote: string, source: string): boolean {
  const src = normalise(source);
  const parts = quote
    .split(/\.{3}|…/)
    .map((p) =>
      normalise(p)
        .replace(/^["']+|["']+$/g, '')
        .trim(),
    )
    .filter((p) => p.length > 0);
  if (parts.length === 0) return false;
  // A fragment of one or two short words proves nothing; require some substance.
  if (parts.join(' ').length < 8) return false;
  if (inOrder(src, parts)) return true;
  // PDFs often space text oddly: letter-spaced headings ("P R O G R A M S") or a word broken at
  // a line end ("6- month"). Compare once more ignoring whitespace only: every letter, digit and
  // punctuation mark must still match exactly and in order.
  const squash = (s: string) => s.replace(/\s+/g, '');
  return inOrder(squash(src), parts.map(squash));
}

function inOrder(src: string, parts: string[]): boolean {
  let from = 0;
  for (const p of parts) {
    const at = src.indexOf(p, from);
    if (at < 0) return false;
    from = at + p.length;
  }
  return true;
}

/** Numbers in a text, normalised ("1,204" -> "1204", "45.90" kept as written minus commas). */
export function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) =>
    n.replace(/,/g, '').replace(/\.$/, ''),
  );
}

/**
 * Every number the answer states must appear in at least one cited source. This catches the most
 * damaging kind of hallucination in tables (a wrong figure) even when the quotes are genuine.
 * Citation markers like [2] are removed first.
 */
export function unsupportedNumbers(answer: string, citedSources: string[]): string[] {
  const available = new Set(citedSources.flatMap(numbersIn));
  return numbersIn(answer.replace(/\[\d+\]/g, '')).filter((n) => !available.has(n));
}
