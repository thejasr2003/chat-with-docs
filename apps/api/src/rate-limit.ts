// Rate limits protect the free-tier Gemini quota and slow down password guessing.
// Auth is limited per IP (no user yet); chat and upload per logged-in user, so people behind
// one office IP do not block each other. In-memory store: fine for one server (see README).
import { rateLimit } from 'express-rate-limit';
import type { Request } from 'express';
import { config } from './config';

// Tests hit the API hundreds of times from one IP; they opt in to limits explicitly.
const enabled = () => config.NODE_ENV !== 'test' || process.env.ENABLE_RATE_LIMITS === '1';

const json = (message: string) => ({ error: message });

export const authLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !enabled(),
  message: json('Too many attempts. Please wait a minute and try again.'),
});

const byUser = (req: Request) => req.userId ?? 'anonymous';

export const chatLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: byUser,
  skip: () => !enabled(),
  message: json('You are asking questions very quickly. Please wait a moment.'),
});

export const uploadLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: byUser,
  skip: () => !enabled(),
  message: json('Upload limit reached (20 per hour). Please try again later.'),
});
