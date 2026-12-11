import type { RequestHandler, Request } from 'express';
import { HttpError } from '../errors';
import { findUserById } from '../repos/users';
import { readSession, SESSION_COOKIE } from './session';

declare module 'express-serve-static-core' {
  interface Request {
    userId?: string;
  }
}

/**
 * Rejects requests without a valid session. Also checks the user still exists, so a token
 * issued before "delete my account" stops working immediately.
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const userId = readSession(req.cookies?.[SESSION_COOKIE]);
  if (!userId || !(await findUserById(userId))) {
    next(new HttpError(401, 'Please log in.'));
    return;
  }
  req.userId = userId;
  next();
};

/** The authenticated user's id. Only call after requireAuth. */
export function uid(req: Request): string {
  if (!req.userId) throw new HttpError(401, 'Please log in.');
  return req.userId;
}
