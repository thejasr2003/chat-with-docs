import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';

export const app = createApp();

/** Signs up a fresh user and returns an agent that carries their session cookie. */
export async function newUser() {
  const agent = request.agent(app);
  const email = `user-${crypto.randomUUID()}@example.com`;
  const res = await agent.post('/api/auth/signup').send({ email, password: 'correct-horse-1' });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status}`);
  return { agent, email, id: res.body.user.id as string };
}
