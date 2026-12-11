import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { app, newUser } from './helpers';

afterEach(() => {
  delete process.env.ENABLE_RATE_LIMITS;
});

describe('hardening', () => {
  it('sets security headers and hides the framework', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('returns a clean 400 for malformed JSON, with no stack trace', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": broken');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(/at \w+ \(|node_modules|SyntaxError/);
  });

  it('rejects oversized uploads with 413', async () => {
    const { agent } = await newUser();
    const big = Buffer.alloc(20 * 1024 * 1024 + 1, 0x20);
    big.write('%PDF-1.7');
    const res = await agent.post('/api/documents').attach('file', big, 'big.pdf');
    expect(res.status).toBe(413);
  });

  it('rate-limits login attempts per IP (10 per minute)', async () => {
    process.env.ENABLE_RATE_LIMITS = '1';
    const fresh = createApp();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await request(fresh)
        .post('/api/auth/login')
        .send({ email: 'x@example.com', password: 'wrong-pass' });
      codes.push(r.status);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});
