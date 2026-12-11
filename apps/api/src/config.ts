// Central config. Reads the repo-root .env once, validates it, and fails fast with a clear
// message instead of crashing later with a confusing error.
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';

const rootEnv = path.resolve(import.meta.dirname, '../../../.env');
// Tests and CI may inject env vars directly, so a missing .env is not an error here.
if (fs.existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (see .env.example)'),
  GEMINI_API_KEY: z.string().default(''),
  // Answers: a fast model by default. The strongest model took 10–40 s per answer on the free
  // tier; safety does not depend on model strength because quotes and numbers are verified.
  GEMINI_CHAT_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  // OCR of scanned pages: the strongest model, because a misread number cannot be verified later.
  GEMINI_OCR_MODEL: z.string().min(1).default('gemini-3.8-flash'),
  GEMINI_EMBED_MODEL: z.string().min(1).default('gemini-embedding-001'),
  // Fast model for understanding questions and for summaries.
  GEMINI_FAST_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  // Backup for answers when the main model is overloaded. A different model on purpose: free-tier
  // limits are counted per model, so overflow does not use up the fast model's quota.
  GEMINI_FALLBACK_MODEL: z.string().min(1).default('gemini-3.1-flash-lite'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be a long random string'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  API_PORT: z.coerce.number().default(4000),
  // Proxies in front of Express. Locally: Next.js (1). On a host like Render: its load balancer
  // + Next.js (2). Rate limits need the real client IP, not the proxy's.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  // Below this cosine similarity, a chunk is not considered evidence (tuned in eval).
  MIN_SIMILARITY: z.coerce.number().default(0.62),
  // Optional: run against an isolated schema (used by tests).
  DB_SCHEMA: z
    .string()
    .regex(/^[a-z_][a-z0-9_]*$/)
    .optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const msg = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Invalid environment configuration:\n${msg}`);
  process.exit(1);
}

export const config = parsed.data;
export const isProd = config.NODE_ENV === 'production';
