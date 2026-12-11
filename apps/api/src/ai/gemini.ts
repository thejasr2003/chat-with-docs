import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { config } from '../config';
import { log } from '../log';
import { EMBED_DIMS, type AiProvider, type EmbedTask, type JsonRequest } from './provider';
import { isTransient, withRetry } from './retry';

// gemini-embedding-001 accepts up to 100 inputs per request and returns one vector each.
// (gemini-embedding-2 merges a list into ONE vector, so it cannot be batched this way.)
const EMBED_BATCH = 100;
const OVERLOAD_COOLDOWN_MS = 60_000;

type Tier = 'quality' | 'fast' | 'ocr';

const OCR_PROMPT =
  'Transcribe this page exactly as written. Render tables as Markdown tables. ' +
  'Do not summarise, explain, translate or add anything. If a word is unreadable, write [illegible].';

export class GeminiProvider implements AiProvider {
  private ai: GoogleGenAI;

  constructor(apiKey: string) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async embed(texts: string[], task: EmbedTask): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH);
      const res = await withRetry(() =>
        this.ai.models.embedContent({
          model: config.GEMINI_EMBED_MODEL,
          contents: batch,
          config: {
            outputDimensionality: EMBED_DIMS,
            // Asymmetric retrieval: documents and questions are embedded differently.
            taskType: task === 'document' ? 'RETRIEVAL_DOCUMENT' : 'RETRIEVAL_QUERY',
          },
        }),
      );
      const vectors = (res.embeddings ?? []).map((e) => e.values ?? []);
      if (vectors.length !== batch.length || vectors.some((v) => v.length !== EMBED_DIMS)) {
        throw new Error('Embedding response did not match the request');
      }
      // Truncated (768-dim) Gemini vectors are not unit length; normalise so cosine is meaningful.
      out.push(...vectors.map(normalise));
    }
    return out;
  }

  async ocrPdfPage(pdfBytes: Uint8Array): Promise<string> {
    const res = await this.generate('ocr', {
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: Buffer.from(pdfBytes).toString('base64'),
              },
            },
            { text: OCR_PROMPT },
          ],
        },
      ],
      config: { temperature: 0 },
    });
    return res.text ?? '';
  }

  async generateJson(req: JsonRequest): Promise<unknown> {
    const res = await this.generate(req.tier, {
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      config: {
        systemInstruction: req.system,
        responseMimeType: 'application/json',
        responseJsonSchema: req.schema,
        temperature: 0,
      },
    });
    return JSON.parse(res.text ?? '');
  }

  /** Per model: skip it until this time, because it recently reported overload or quota (429). */
  private overloadedUntil = new Map<string, number>();

  /**
   * Which models to try, in order. Answers prefer the strongest model, then a backup that has
   * its OWN free-tier quota, then the fast model. Quick tasks (understanding the question,
   * summaries) prefer the fast model. Safety does not depend on which model answers: quotes
   * and numbers are verified either way.
   */
  private chain(tier: Tier): string[] {
    const {
      GEMINI_CHAT_MODEL: chat,
      GEMINI_FALLBACK_MODEL: backup,
      GEMINI_FAST_MODEL: fast,
      GEMINI_OCR_MODEL: ocr,
    } = config;
    const order =
      tier === 'ocr'
        ? [ocr, chat, backup]
        : tier === 'quality'
          ? [chat, backup, fast]
          : [fast, backup];
    return [...new Set(order)];
  }

  /**
   * Calls the first healthy model of the tier's chain, with retries. A model that is still
   * overloaded after retries is skipped for a minute (circuit breaker), so every question does
   * not pay for the same failed retries.
   */
  private async generate(
    tier: Tier,
    params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  ) {
    // A time limit per call: a slow model counts as overloaded and the next one takes over,
    // so one stuck request cannot keep the user waiting for minutes.
    const timeout = tier === 'ocr' ? 60_000 : 30_000;
    const call = (model: string) =>
      this.ai.models.generateContent({
        ...params,
        model,
        config: {
          ...params.config,
          httpOptions: { timeout },
          // Lite models reject a thinking level; the full Flash models think less (faster) with LOW.
          ...(model.endsWith('-lite')
            ? {}
            : { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }),
        },
      });
    const models = this.chain(tier);
    const healthy = models.filter((m) => (this.overloadedUntil.get(m) ?? 0) < Date.now());
    const toTry = healthy.length > 0 ? healthy : models; // all cooling down: try anyway
    let lastErr: unknown;
    for (const [i, model] of toTry.entries()) {
      try {
        return await withRetry(() => call(model), 3);
      } catch (err) {
        lastErr = err;
        if (!isTransient(err)) throw err;
        this.overloadedUntil.set(model, Date.now() + OVERLOAD_COOLDOWN_MS);
        const next = toTry[i + 1];
        if (next) log.warn('model_fallback', { from: model, to: next });
      }
    }
    throw lastErr;
  }
}

export function normalise(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}
