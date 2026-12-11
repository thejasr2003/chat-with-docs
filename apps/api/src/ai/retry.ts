// Retries transient Gemini failures (rate limits, overload) with exponential backoff + jitter.
// The free tier returns 429 under load and 503 "high demand" fairly often.

/** Our own per-call time limit fired: the model is too slow right now. */
export function isTimeout(err: unknown): boolean {
  const { name = '', message = '' } = (err ?? {}) as { name?: string; message?: string };
  return name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|aborted/i.test(message);
}

export function isTransient(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 500 || status === 503 || status === 504) return true;
  return isTimeout(err); // treat slowness like overload: the caller moves to the next model
}

export async function withRetry<T>(fn: () => Promise<T>, attempts = 4, baseMs = 1000): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      // A timeout is not retried on the same model: waiting again would double the delay.
      if (!isTransient(err) || isTimeout(err) || i === attempts - 1) break;
      const delay = baseMs * 2 ** i + Math.random() * 250;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

/** Runs at most `limit` tasks at a time; used to cap parallel OCR calls. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, i: number) => Promise<R>,
) {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  });
  await Promise.all(workers);
  return results;
}
