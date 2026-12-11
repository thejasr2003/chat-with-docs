// Deterministic offline stand-in for Gemini, used by tests. It records every request so tests
// can inspect exactly what a real model would have been shown (e.g. injection escaping).
import crypto from 'node:crypto';
import { normalise } from './gemini';
import { EMBED_DIMS, type AiProvider, type EmbedTask, type JsonRequest } from './provider';

const STOP = new Set(
  'the a an of to in on for and or is are was were be by with what which who how when where does do did this that it its from at as about my your our their'.split(
    ' ',
  ),
);

export function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 1 && !STOP.has(w));
}

/** Bag-of-words hashed into 768 dims: texts sharing words get high cosine similarity. */
function fakeVector(text: string): number[] {
  const v = new Array<number>(EMBED_DIMS).fill(0);
  for (const w of words(text)) {
    const h = crypto.createHash('md5').update(w).digest();
    const i = h.readUInt16BE(0) % EMBED_DIMS;
    v[i] = (v[i] ?? 0) + 1;
  }
  if (!v.some((x) => x !== 0)) v[0] = 1; // no words: avoid a zero vector
  return normalise(v);
}

export class FakeProvider implements AiProvider {
  requests: JsonRequest[] = [];
  ocrCalls = 0;
  /** Tests may override the next answers, e.g. to simulate a model that invents a quote. */
  answerOverride: ((req: JsonRequest) => unknown) | null = null;

  async embed(texts: string[], _task: EmbedTask) {
    return texts.map(fakeVector);
  }

  async ocrPdfPage(_pdf: Uint8Array) {
    this.ocrCalls++;
    return 'Scanned page text: the warehouse inventory count is 1,204 pallets.';
  }

  async generateJson(req: JsonRequest): Promise<unknown> {
    this.requests.push(req);
    if ('summary' in ((req.schema.properties as object) ?? {})) {
      return {
        summary: 'A short test summary of the document.',
        suggestedQuestions: ['What is this document about?', 'What are the key numbers?'],
      };
    }
    if (this.answerOverride) return this.answerOverride(req);
    return naiveAnswer(req.user);
  }
}

/** Answers like a cautious model: picks the excerpt sentence sharing the most question words. */
function naiveAnswer(prompt: string) {
  const question = prompt.match(/<question>([\s\S]*?)<\/question>/)?.[1] ?? '';
  const qWords = new Set(words(question));
  const excerpts = [
    ...prompt.matchAll(/<document_excerpt id="([^"]+)"[^>]*>([\s\S]*?)<\/document_excerpt>/g),
  ];
  let best: { id: string; sentence: string; score: number } | null = null;
  for (const [, id, body] of excerpts) {
    for (const sentence of (body ?? '').split(/(?<=[.!?])\s+|\n+/)) {
      const score = words(sentence).filter((w) => qWords.has(w)).length;
      if (score > 0 && (!best || score > best.score))
        best = { id: id!, sentence: sentence.trim(), score };
    }
  }
  if (!best || best.score < 2) return { answerable: false, answer: '', citations: [] };
  const quote = best.sentence.split(/\s+/).slice(0, 30).join(' ');
  return { answerable: true, answer: `${quote} [1]`, citations: [{ sourceId: best.id, quote }] };
}
