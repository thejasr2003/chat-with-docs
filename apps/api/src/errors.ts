import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { log } from './log';

/** An error that is safe to show to the client. Anything else becomes a generic 500. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

// Not-owned and not-existing look identical on purpose (R2: do not leak existence).
export const notFound = () => new HttpError(404, 'Not found');

export const notFoundRoute: RequestHandler = (_req, _res, next) => next(notFound());

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid request' });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return;
  }
  // Multer and body-parser errors carry a status; map the common ones to friendly messages.
  if (err?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'File is too large (max 20 MB).' });
    return;
  }
  if (typeof err?.status === 'number' && err.status < 500) {
    res.status(err.status).json({ error: 'Invalid request' });
    return;
  }
  // Unknown error: log the type and route only (never request bodies), return no stack trace.
  log.error('unhandled_error', { path: req.path, name: err?.name, message: err?.message });
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
};
