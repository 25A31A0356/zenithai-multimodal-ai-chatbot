import { describe, expect, it } from 'vitest';
import { prisma } from '../src/config/prisma';
import { testOutbox } from '../src/services/email.service';
import { STRONG, client, signedInClient } from './helpers';

describe('auth', () => {
  it('rejects state-changing requests without a CSRF token', async () => {
    const { agent } = await client();
    const res = await agent.post('/api/auth/login').send({ email: 'a@b.co', password: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF');
  });

  it('validates signup input and enforces a strong password', async () => {
    const { agent, csrf } = await client();
    const weak = await agent
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrf)
      .send({ fullName: 'Ann', email: 'ann@example.com', password: 'password', confirmPassword: 'password' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.details.some((d: { field: string }) => d.field === 'password')).toBe(true);

    const mismatch = await agent
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrf)
      .send({ fullName: 'Ann', email: 'ann@example.com', password: STRONG, confirmPassword: STRONG + 'x' });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.details[0].field).toBe('confirmPassword');

    const badEmail = await agent
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrf)
      .send({ fullName: 'Ann', email: 'not-an-email', password: STRONG, confirmPassword: STRONG });
    expect(badEmail.status).toBe(400);
  });

  it('signs up (hashed password, no session), blocks duplicates, logs in with an HTTP-only cookie', async () => {
    const { agent, csrf } = await client();
    const body = { fullName: 'Ann Lee', email: 'Ann@Example.com', password: STRONG, confirmPassword: STRONG };
    const res = await agent.post('/api/auth/signup').set('X-CSRF-Token', csrf).send(body);
    expect(res.status).toBe(201);
    expect(res.body.message).toMatch(/created successfully/i);
    expect(res.headers['set-cookie']?.toString() ?? '').not.toMatch(/sid=/);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'ann@example.com' } });
    expect(user.passwordHash).not.toContain(STRONG);
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);

    const dup = await agent.post('/api/auth/signup').set('X-CSRF-Token', csrf).send({ ...body, email: 'ann@example.com' });
    expect(dup.status).toBe(409);

    const wrong = await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email: 'ann@example.com', password: 'Wrong!Pass1' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.message).toBe('Incorrect email or password.');

    const login = await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email: 'ann@example.com', password: STRONG, rememberMe: true });
    expect(login.status).toBe(200);
    const cookie = login.headers['set-cookie'].toString();
    expect(cookie).toMatch(/sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(login.body.user).toEqual(expect.objectContaining({ email: 'ann@example.com', fullName: 'Ann Lee' }));
    expect(login.body.user.passwordHash).toBeUndefined();

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.preferences.theme).toBe('SYSTEM');

    await agent.post('/api/auth/logout').set('X-CSRF-Token', csrf).expect(200);
    await agent.get('/api/auth/me').expect(401);
  });

  it('protects routes from anonymous users', async () => {
    const { agent } = await client();
    for (const path of ['/api/auth/me', '/api/conversations', '/api/ai/status']) {
      expect((await agent.get(path)).status).toBe(401);
    }
  });

  it('runs the forgot/reset password flow with a single-use token', async () => {
    const { agent, csrf, email } = await signedInClient();
    testOutbox.length = 0;
    const unknown = await agent.post('/api/auth/forgot-password').set('X-CSRF-Token', csrf).send({ email: 'nobody@example.com' });
    expect(unknown.status).toBe(200); // same answer: no account enumeration
    expect(testOutbox).toHaveLength(0);

    await agent.post('/api/auth/forgot-password').set('X-CSRF-Token', csrf).send({ email }).expect(200);
    expect(testOutbox).toHaveLength(1);
    const token = new URL(testOutbox[0].link).searchParams.get('token')!;
    const NEW = 'N3w!Password';

    const weak = await agent.post('/api/auth/reset-password').set('X-CSRF-Token', csrf).send({ token, password: 'weak', confirmPassword: 'weak' });
    expect(weak.status).toBe(400);

    await agent.post('/api/auth/reset-password').set('X-CSRF-Token', csrf).send({ token, password: NEW, confirmPassword: NEW }).expect(200);
    // All sessions were revoked
    await agent.get('/api/auth/me').expect(401);
    // Token is single-use
    const reuse = await agent.post('/api/auth/reset-password').set('X-CSRF-Token', csrf).send({ token, password: NEW, confirmPassword: NEW });
    expect(reuse.status).toBe(400);

    await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: STRONG }).expect(401);
    await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: NEW }).expect(200);
  });
});
