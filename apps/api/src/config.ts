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
  GEMINI_CHAT_MODEL: z.string().min(1).default('gemini-3.8-flash'),
  GEMINI_EMBED_MODEL: z.string().min(1).default('gemini-embedding-001'),
  // Fast model for summaries, and the fallback when the main model is overloaded (503/429).
  GEMINI_FAST_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be a long random string'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  API_PORT: z.coerce.number().default(4000),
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
