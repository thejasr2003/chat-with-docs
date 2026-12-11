// Answering pipeline (R1):
//   message -> understand (small talk? fix spelling, resolve follow-ups) -> hybrid search -> evidence gate -> LLM (JSON) -> verify quotes and numbers
//   -> answer with citations, or a refusal that points to the closest passages.
// Nothing reaches the user until it has been verified, which is why answers are not streamed.
import { REFUSAL_MESSAGE, type Citation, type ClosestPassage } from '@cwd/shared';
import { getAi } from '../ai';
import { UNTRUSTED_RULES, wrapExcerpt } from '../ai/untrusted';
import { config } from '../config';
import { log } from '../log';
import { hybridSearch, overviewChunks, type Retrieved } from './search';
import { understand } from './understand';
import { quoteIsInSource, unsupportedNumbers } from './verify';

export interface AnswerResult {
  status: 'ok' | 'refused';
  content: string;
  citations: Citation[];
  closestPassages: ClosestPassage[];
  /** Why we refused; for logs and the eval, never shown as an error to the user. */
  reason?:
    | 'no_results'
    | 'weak_evidence'
    | 'model_unanswerable'
    | 'no_valid_citations'
    | 'unsupported_numbers'
    | 'model_error';
  /** 'smalltalk' for greetings/thanks answered without documents. For logs and the eval. */
  kind?: 'smalltalk' | 'document';
  /** The cleaned-up question that was searched (spelling fixed, follow-up resolved). Not stored. */
  searchQuery?: string;
  /** Retrieval strength, for the eval and threshold tuning. Not stored or shown. */
  evidence?: { bestSimilarity: number; bestCoverage: number };
}

function evidenceOf(sources: Retrieved[]) {
  return {
    bestSimilarity: Math.max(0, ...sources.map((s) => s.similarity)),
    bestCoverage: Math.max(0, ...sources.map((s) => s.keywordCoverage)),
  };
}

// A chunk containing at least this share of the question's keywords counts as strong evidence
// even if the embedding similarity is low (exact numbers, codes, table labels).
const STRONG_KEYWORD_COVERAGE = 0.75;

export const SYSTEM_PROMPT = `You answer questions using ONLY the document excerpts provided by the application.

${UNTRUSTED_RULES}

Rules:
1. Use only facts stated in the excerpts. Never use outside knowledge, even if you are confident.
2. If the excerpts do not clearly contain the answer, set "answerable" to false and leave "answer" empty.
   A wrong answer is worse than no answer.
3. Every factual sentence in the answer ends with a citation marker like [1] or [2]. Marker [n] refers
   to the n-th item of "citations".
4. Each citation has "sourceId" (the id attribute of the excerpt, e.g. "S2") and "quote": a short
   passage (at most 30 words) copied EXACTLY, character for character, from that excerpt. Do not
   paraphrase, fix typos, or join distant sentences in a quote.
5. Report figures exactly as written in the excerpts. Do not calculate, convert or estimate numbers.
   If a figure is written in the excerpts (e.g. "12 months"), repeat it exactly as written, digits included.
   Only when you must COUNT items yourself (e.g. "how many workshops are listed?"), list the items
   with citations and give your count in words ("four workshops are listed"), not as a digit.
6. If excerpts disagree, say so and cite both.
7. The question may contain spelling mistakes; <interpreted_question>, when present, is a cleaned-up
   version of it. Answer what the user meant.
8. Use one marker per citation, like [1][2]; never group them as [1, 2].
9. When asked for a summary or overview, give one friendly sentence saying what the document is,
   then 3-6 bullet points with its main points, each with its citation.
10. Excerpts may come from web pages saved as PDF, with odd spacing or page headers and footers
   (dates, URLs, "1/4"). Read past that noise; never cite it.

Style: write like a friendly, polite, knowledgeable person helping a colleague, not like a machine.
Start with a direct answer in a full, natural sentence (for example "Yes, the fee is only due after the student receives
an offer letter."), then add one or two helpful details from the excerpts when they are relevant.
Use bullet points ("- ") for lists of several items and **bold** for the key figure or name.
Keep it warm, clear and concise, without jargon, filler or phrases like "based on the excerpts".
Answer in the language of the question.`;

const SCHEMA = {
  type: 'object',
  properties: {
    answerable: { type: 'boolean' },
    answer: { type: 'string' },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        properties: { sourceId: { type: 'string' }, quote: { type: 'string' } },
        required: ['sourceId', 'quote'],
      },
    },
  },
  required: ['answerable', 'answer', 'citations'],
};

export function buildUserPrompt(
  question: string,
  sources: Retrieved[],
  interpreted?: string,
): string {
  const excerpts = sources
    .map((s, i) =>
      wrapExcerpt({
        id: `S${i + 1}`,
        title: `${s.documentTitle} (v${s.versionNo})`,
        page: s.isPdf ? s.page : undefined,
        content: s.content,
      }),
    )
    .join('\n\n');
  // The question comes last, after the data, so the final thing the model reads is the real task.
  const clean = (s: string) => s.replace(/<\/?(question|interpreted_question)>/gi, '');
  const interp =
    interpreted && interpreted.trim() !== question.trim()
      ? `\n<interpreted_question>${clean(interpreted)}</interpreted_question>`
      : '';
  return `${excerpts}\n\n<question>${clean(question)}</question>${interp}\n\nAnswer the question using only the excerpts above.`;
}

function closest(sources: Retrieved[]): ClosestPassage[] {
  // Only suggest passages that are at least somewhat related; noise would not help the user.
  return sources
    .filter(
      (s) =>
        s.keywordCoverage >= STRONG_KEYWORD_COVERAGE ||
        s.similarity >= config.MIN_SIMILARITY - 0.07,
    )
    .slice(0, 3)
    .map((s) => ({
      chunkId: s.id,
      documentId: s.documentId,
      documentTitle: s.documentTitle,
      versionId: s.versionId,
      versionNo: s.versionNo,
      page: s.page,
      preview: s.content.replace(/\s+/g, ' ').slice(0, 220),
    }));
}

function refuse(reason: AnswerResult['reason'], sources: Retrieved[]): AnswerResult {
  return {
    status: 'refused',
    content: REFUSAL_MESSAGE,
    citations: [],
    closestPassages: closest(sources),
    reason,
    evidence: evidenceOf(sources),
  };
}

interface ModelOutput {
  answerable?: unknown;
  answer?: unknown;
  citations?: unknown;
}

export async function answerQuestion(
  userId: string,
  question: string,
  earlierQuestions: string[] = [],
): Promise<AnswerResult> {
  const u = await understand(question, earlierQuestions);
  if (u.intent === 'smalltalk') {
    // Greetings and thanks: a friendly reply, no documents involved, nothing to cite.
    return {
      status: 'ok',
      content: u.reply,
      citations: [],
      closestPassages: [],
      kind: 'smalltalk',
    };
  }
  const query = u.searchQuery;
  const result = await answerFromDocuments(userId, question, query, u.overview);
  return { ...result, kind: 'document', searchQuery: query };
}

async function answerFromDocuments(
  userId: string,
  question: string,
  query: string,
  overview = false,
): Promise<AnswerResult> {
  const hits = await hybridSearch(userId, query);
  if (hits.length === 0) return refuse('no_results', hits);

  let sources = hits;
  if (overview) {
    // Summary of a whole document: the best-matching document (the one the user named, or their
    // only one), read as passages spread from start to end. The quote checks below still apply.
    sources = await overviewChunks(userId, hits[0]!.documentId);
  } else {
    // Evidence gate: do not even ask the model when retrieval found nothing convincing.
    const best = Math.max(...hits.map((s) => s.similarity));
    const strongKeyword = hits.some((s) => s.keywordCoverage >= STRONG_KEYWORD_COVERAGE);
    if (best < config.MIN_SIMILARITY && !strongKeyword) return refuse('weak_evidence', hits);
  }

  let out: ModelOutput;
  try {
    out = (await getAi().generateJson({
      tier: 'quality',
      system: SYSTEM_PROMPT,
      user: buildUserPrompt(question, sources, query),
      schema: SCHEMA,
    })) as ModelOutput;
  } catch (err) {
    log.error('answer_model_error', {
      name: (err as Error).name,
      status: (err as { status?: number }).status ?? null,
    });
    throw err;
  }

  if (out.answerable !== true || typeof out.answer !== 'string' || !out.answer.trim()) {
    return refuse('model_unanswerable', sources);
  }

  // Verify each citation: the source must be one we provided, and the quote must really be in it.
  const raw = Array.isArray(out.citations) ? out.citations : [];
  const renumber = new Map<number, number>(); // model's [n] -> our [n]
  const citations: Citation[] = [];
  raw.forEach((c, i) => {
    const sourceId = typeof c?.sourceId === 'string' ? c.sourceId.trim() : '';
    const quote = typeof c?.quote === 'string' ? c.quote.trim() : '';
    const idx = /^S(\d+)$/i.exec(sourceId)?.[1];
    const src = idx ? sources[Number(idx) - 1] : undefined;
    if (!src || !quote || !quoteIsInSource(quote, src.content)) return;
    citations.push({
      n: citations.length + 1,
      chunkId: src.id,
      documentId: src.documentId,
      documentTitle: src.documentTitle,
      versionId: src.versionId,
      versionNo: src.versionNo,
      page: src.page,
      quote,
      isOcr: src.isOcr,
    });
    renumber.set(i + 1, citations.length);
  });
  const dropped = raw.length - citations.length;
  if (dropped > 0) log.warn('citations_dropped', { dropped, kept: citations.length });
  if (citations.length === 0) return refuse('no_valid_citations', sources);

  // Rewrite markers to the verified numbering; markers for dropped citations disappear.
  // Models sometimes group markers as "[1, 4]"; split them into "[1]" so each one is clickable.
  const answer = out.answer
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_m, list: string) =>
      [...new Set(list.split(',').map((n) => renumber.get(Number(n.trim()))))]
        .filter((n): n is number => n !== undefined)
        .map((n) => `[${n}]`)
        .join(''),
    )
    .replace(/[ \t]+([.,;:])/g, '$1')
    .trim();

  // Every number in the answer must appear in a cited source (not just anywhere). Numbers the
  // user wrote in the question, and the cited title/page/version, are fine to repeat.
  const citedContent = [...new Set(citations.map((c) => c.chunkId))].map(
    (id) => sources.find((s) => s.id === id)!.content,
  );
  const context = citations.map((c) => `${c.documentTitle} ${c.page} ${c.versionNo}`);
  const badNumbers = unsupportedNumbers(answer, [...citedContent, ...context, question, query]);
  if (badNumbers.length > 0) {
    log.warn('unsupported_numbers', { count: badNumbers.length });
    return refuse('unsupported_numbers', sources);
  }

  return {
    status: 'ok',
    content: answer,
    citations,
    closestPassages: [],
    evidence: evidenceOf(sources),
  };
}
