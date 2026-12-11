import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { config } from '../config';
import { log } from '../log';
import { EMBED_DIMS, type AiProvider, type EmbedTask, type JsonRequest } from './provider';
import { isTransient, withRetry } from './retry';

// gemini-embedding-001 accepts up to 100 inputs per request and returns one vector each.
// (gemini-embedding-2 merges a list into ONE vector, so it cannot be batched this way.)
const EMBED_BATCH = 100;
const OVERLOAD_COOLDOWN_MS = 60_000;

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
    const res = await this.generate('quality', {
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

  /** Until this time, skip the quality model: it recently reported overload (circuit breaker). */
  private overloadedUntil = 0;

  /**
   * Calls the model for the tier, with retries. If the quality model is still overloaded after
   * retries, fall back to the fast model rather than failing the user's request, and keep using
   * the fast model for a minute so every question does not pay for the same failed retries.
   * Safety does not depend on which model answers: quotes and numbers are verified either way.
   */
  private async generate(
    tier: 'quality' | 'fast',
    params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  ) {
    const fast = config.GEMINI_FAST_MODEL;
    const wanted = tier === 'quality' ? config.GEMINI_CHAT_MODEL : fast;
    const primary = wanted !== fast && Date.now() < this.overloadedUntil ? fast : wanted;
    const call = (model: string) =>
      this.ai.models.generateContent({
        ...params,
        model,
        config: { ...params.config, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      });
    try {
      return await withRetry(() => call(primary), 3);
    } catch (err) {
      if (!isTransient(err) || primary === fast) throw err;
      this.overloadedUntil = Date.now() + OVERLOAD_COOLDOWN_MS;
      log.warn('model_fallback', { from: primary, to: fast });
      return withRetry(() => call(fast), 3);
    }
  }
}

export function normalise(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}
