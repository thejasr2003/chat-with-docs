import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { deleteAccountSchema } from '@cwd/shared';
import { requireAuth, uid } from '../auth/middleware';
import { clearSessionCookie } from '../auth/session';
import { HttpError } from '../errors';
import { deleteUser, findUserById, findUserByEmail } from '../repos/users';

export const accountRouter = Router();

/**
 * Deletes the account and everything in it (documents, file bytes, chunks, embeddings, chats).
 * Asks for the password again, because this cannot be undone.
 */
accountRouter.delete('/account', requireAuth, async (req, res) => {
  const userId = uid(req);
  const { password } = deleteAccountSchema.parse(req.body ?? {});
  const me = await findUserById(userId);
  const user = me ? await findUserByEmail(me.email) : null;
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(403, 'Password is incorrect.');
  }
  await deleteUser(userId);
  clearSessionCookie(res);
  res.status(204).end();
});
