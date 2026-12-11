import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { credentialsSchema } from '@cwd/shared';
import { HttpError } from '../errors';
import { createUser, findUserByEmail, findUserById } from '../repos/users';
import { clearSessionCookie, setSessionCookie } from '../auth/session';
import { requireAuth, uid } from '../auth/middleware';
import { authLimiter } from '../rate-limit';

export const authRouter = Router();

const BCRYPT_COST = 12;
// Compared against when the email does not exist, so a wrong email and a wrong password take
// the same time to fail (no account enumeration by timing).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_COST);

authRouter.post('/auth/signup', authLimiter, async (req, res) => {
  const { email, password } = credentialsSchema.parse(req.body);
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const user = await createUser(email, hash);
  if (!user) throw new HttpError(409, 'An account with this email already exists. Try logging in.');
  setSessionCookie(res, user.id);
  res.status(201).json({ user: { id: user.id, email: user.email } });
});

authRouter.post('/auth/login', authLimiter, async (req, res) => {
  const { email, password } = credentialsSchema.parse(req.body);
  const user = await findUserByEmail(email);
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'Email or password is incorrect.');
  setSessionCookie(res, user.id);
  res.json({ user: { id: user.id, email: user.email } });
});

authRouter.post('/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/auth/me', requireAuth, async (req, res) => {
  const user = await findUserById(uid(req));
  res.json({ user });
});
