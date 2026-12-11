// Session = a signed JWT holding only the user id, stored in an httpOnly cookie.
// httpOnly: page scripts (and any XSS) cannot read it. SameSite=Lax: other sites cannot make
// the browser send it on cross-site POSTs, which blocks CSRF on our JSON API.
import jwt from 'jsonwebtoken';
import type { CookieOptions, Response } from 'express';
import { config, isProd } from '../config';

export const SESSION_COOKIE = 'cwd_session';
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

const cookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: isProd,
  path: '/',
};

export function setSessionCookie(res: Response, userId: string) {
  const token = jwt.sign({ sub: userId }, config.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: MAX_AGE_SECONDS,
  });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: MAX_AGE_SECONDS * 1000 });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, cookieOptions);
}

/** Returns the user id from a valid token, or null. Pinning the algorithm blocks "alg: none". */
export function readSession(token: string | undefined): string | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
    return typeof payload === 'object' && typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}
