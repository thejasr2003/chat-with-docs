// The app talks to AI only through this interface. Two implementations:
//   - GeminiProvider: the real thing.
//   - FakeProvider:   deterministic, offline, used by tests.
// Keeping the surface this small makes the prompt-injection story simple: the model gets text
// in, JSON out, and has no tools, so it cannot fetch or change anything.

export type EmbedTask = 'document' | 'query';

export interface JsonRequest {
  /** Fixed instructions written by us. Never contains document text. */
  system: string;
  /** The task, including untrusted excerpts wrapped in <document_excerpt> tags. */
  user: string;
  /** JSON Schema the model's output must follow. */
  schema: Record<string, unknown>;
  /** 'quality' for answers, 'fast' for summaries. */
  tier: 'quality' | 'fast';
}

export interface AiProvider {
  /** One vector (768 dims, unit length) per input text, in the same order. */
  embed(texts: string[], task: EmbedTask): Promise<number[][]>;
  /** Transcribe a single-page PDF (a scanned page) to text. */
  ocrPdfPage(pdfBytes: Uint8Array): Promise<string>;
  /** Run a prompt and return the parsed JSON object. Throws if the output is not valid JSON. */
  generateJson(req: JsonRequest): Promise<unknown>;
}

export const EMBED_DIMS = 768;
