import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, newUser } from './helpers';

describe('auth', () => {
  it('signs up, sets an httpOnly SameSite=Lax cookie, and /me returns the user', async () => {
    const email = `a-${Date.now()}@example.com`;
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/signup').send({ email, password: 'longenough' });
    expect(res.status).toBe(201);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/cwd_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
    expect(me.body.user.password_hash).toBeUndefined();
  });

  it('rejects short passwords and bad emails', async () => {
    const r1 = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'x@example.com', password: 'short' });
    expect(r1.status).toBe(400);
    const r2 = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'nope', password: 'longenough' });
    expect(r2.status).toBe(400);
  });

  it('rejects duplicate signup, case-insensitively', async () => {
    const { email } = await newUser();
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: email.toUpperCase(), password: 'longenough' });
    expect(res.status).toBe(409);
  });

  it('logs in with the right password only, with the same message for unknown emails', async () => {
    const { email } = await newUser();
    const good = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'correct-horse-1' });
    expect(good.status).toBe(200);
    const bad = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'wrong-password' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong-password' });
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.body.error).toBe(unknown.body.error);
  });

  it('protects routes without a session and after logout', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const { agent } = await newUser();
    await agent.post('/api/auth/logout');
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('rejects a forged token', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', 'cwd_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.');
    expect(res.status).toBe(401);
  });
});
