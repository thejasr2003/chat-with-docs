import { Router } from 'express';
import { z } from 'zod';
import { askSchema, createConversationSchema } from '@cwd/shared';
import { requireAuth, uid } from '../auth/middleware';
import { HttpError, notFound } from '../errors';
import { answerQuestion } from '../rag/answer';
import {
  conversationExists,
  createConversation,
  deleteConversation,
  listConversations,
  listMessages,
  recentQuestions,
  renameIfUntitled,
  saveExchange,
} from '../repos/conversations';
import { log } from '../log';
import { chatLimiter } from '../rate-limit';

const idParam = z.uuid();
export const conversationsRouter = Router();
conversationsRouter.use('/conversations', requireAuth);

/** Parses :id and confirms ownership; anything else is a plain 404 (R2). */
async function ownedConversation(userId: string, raw: string | undefined) {
  const id = idParam.safeParse(raw);
  if (!id.success || !(await conversationExists(userId, id.data))) throw notFound();
  return id.data;
}

conversationsRouter.get('/conversations', async (req, res) => {
  res.json({ conversations: await listConversations(uid(req)) });
});

conversationsRouter.post('/conversations', async (req, res) => {
  const { title } = createConversationSchema.parse(req.body ?? {});
  res.status(201).json({ conversation: await createConversation(uid(req), title || 'New chat') });
});

conversationsRouter.delete('/conversations/:id', async (req, res) => {
  const userId = uid(req);
  const id = await ownedConversation(userId, req.params.id);
  await deleteConversation(userId, id);
  res.status(204).end();
});

conversationsRouter.get('/conversations/:id/messages', async (req, res) => {
  const userId = uid(req);
  const id = await ownedConversation(userId, req.params.id);
  res.json({ messages: await listMessages(userId, id) });
});

conversationsRouter.post('/conversations/:id/messages', chatLimiter, async (req, res) => {
  const userId = uid(req);
  const id = await ownedConversation(userId, req.params.id);
  const { question } = askSchema.parse(req.body);
  const started = Date.now();
  let result;
  try {
    const earlier = await recentQuestions(userId, id);
    result = await answerQuestion(userId, question, earlier);
  } catch {
    throw new HttpError(503, 'The AI service is busy right now. Please try again in a moment.');
  }
  const saved = await saveExchange(userId, id, question, result);
  await renameIfUntitled(userId, id, question.slice(0, 60));
  // Ids, status and timing only: never the question or answer text (R2).
  log.info('answered', {
    conversationId: id,
    status: result.status,
    kind: result.kind ?? null,
    reason: result.reason ?? null,
    ms: Date.now() - started,
  });
  res.status(201).json(saved);
});
