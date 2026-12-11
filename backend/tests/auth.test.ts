import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { SESSION_COOKIE } from '../src/modules/auth/session-cookie.js';
import { resetDatabase } from './helpers/db.js';

const app = createApp();
const validSignup = { name: 'Alice', email: 'alice@example.com', password: 'correct-horse-1' };

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

function sessionCookie(res: request.Response): string {
  const cookies = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = cookies?.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) throw new Error('No session cookie set');
  return cookie;
}

describe('POST /api/auth/signup', () => {
  it('creates the user, sets a secure session cookie and never returns the hash', async () => {
    const res = await request(app).post('/api/auth/signup').send(validSignup);

    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ name: 'Alice', email: 'alice@example.com' });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);

    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);

    const stored = await prisma.user.findUniqueOrThrow({ where: { email: 'alice@example.com' } });
    expect(stored.passwordHash).not.toBe(validSignup.password);
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
  });

  it('normalizes the email so case variants are one account', async () => {
    await request(app).post('/api/auth/signup').send(validSignup).expect(201);
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...validSignup, email: '  ALICE@Example.COM ' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('rejects a duplicate email with 409', async () => {
    await request(app).post('/api/auth/signup').send(validSignup).expect(201);
    const res = await request(app).post('/api/auth/signup').send(validSignup);

    expect(res.status).toBe(409);
    expect(await prisma.user.count()).toBe(1);
  });

  it.each([
    ['missing name', { ...validSignup, name: '' }],
    ['invalid email', { ...validSignup, email: 'not-an-email' }],
    ['short password', { ...validSignup, password: 'abc1' }],
    ['password without a digit', { ...validSignup, password: 'onlyletters' }],
    ['password over 72 bytes', { ...validSignup, password: `a1${'é'.repeat(40)}` }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await request(app).post('/api/auth/signup').send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await prisma.user.count()).toBe(0);
  });

  it('ignores a client-supplied id', async () => {
    const forcedId = '00000000-0000-0000-0000-000000000001';
    const res = await request(app).post('/api/auth/signup').send({ ...validSignup, id: forcedId });

    expect(res.status).toBe(201);
    expect(res.body.data.user.id).not.toBe(forcedId);
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await request(app).post('/api/auth/signup').send(validSignup).expect(201);
  });

  it('logs in with valid credentials and sets the session cookie', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'Alice@Example.com', password: validSignup.password });

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('alice@example.com');
    expect(sessionCookie(res)).toMatch(/HttpOnly/i);
  });

  it('returns the same 401 for a wrong password and an unknown email', async () => {
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: validSignup.email, password: 'wrong-password-1' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong-password-1' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error.message).toBe(unknownEmail.body.error.message);
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
  });

  it('rate-limits repeated attempts with 429', async () => {
    const limitedApp = createApp({ authRateLimitMax: 3 });
    const attempt = () =>
      request(limitedApp).post('/api/auth/login').send({ email: validSignup.email, password: 'nope-1234' });

    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('GET /api/auth/me and logout', () => {
  it('returns the current user for a valid session', async () => {
    const signup = await request(app).post('/api/auth/signup').send(validSignup);
    const res = await request(app).get('/api/auth/me').set('Cookie', sessionCookie(signup));

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('alice@example.com');
  });

  it('returns 401 without a session', async () => {
    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a token signed with another secret', async () => {
    const user = await prisma.user.create({
      data: { name: 'Mallory', email: 'm@example.com', passwordHash: 'x' },
    });
    const forged = jwt.sign({}, 'some-other-secret-that-is-long-enough!!', {
      subject: user.id,
      issuer: 'docuchat',
    });

    const res = await request(app).get('/api/auth/me').set('Cookie', `${SESSION_COOKIE}=${forged}`);
    expect(res.status).toBe(401);
  });

  it('rejects an unsigned "alg: none" token', async () => {
    const user = await prisma.user.create({
      data: { name: 'Mallory', email: 'm@example.com', passwordHash: 'x' },
    });
    const unsigned = jwt.sign({}, '', { algorithm: 'none', subject: user.id, issuer: 'docuchat' });

    const res = await request(app).get('/api/auth/me').set('Cookie', `${SESSION_COOKIE}=${unsigned}`);
    expect(res.status).toBe(401);
  });

  it('rejects the session of a deleted user', async () => {
    const signup = await request(app).post('/api/auth/signup').send(validSignup);
    await prisma.user.deleteMany();

    const res = await request(app).get('/api/auth/me').set('Cookie', sessionCookie(signup));
    expect(res.status).toBe(401);
  });

  it('logout clears the session cookie', async () => {
    const res = await request(app).post('/api/auth/logout');

    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });
});

describe('cross-origin protection', () => {
  it('blocks a state-changing request from another origin', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: validSignup.email, password: validSignup.password });

    expect(res.status).toBe(403);
  });

  it('allows the frontend origin', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .set('Origin', 'http://localhost:3000')
      .send(validSignup);

    expect(res.status).toBe(201);
  });
});
