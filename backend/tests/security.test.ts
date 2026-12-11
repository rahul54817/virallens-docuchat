import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env, envSchema } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { NO_ANSWER_MESSAGE } from '../src/services/rag.service.js';
import { resetDatabase } from './helpers/db.js';

const startProcessing = vi.fn<(versionId: string) => void>();
const app = createApp({
  startProcessing,
  answer: async () => ({ status: 'no_answer', answer: NO_ANSWER_MESSAGE, citations: [], reason: 'NO_RELEVANT_CHUNKS' }),
});

beforeEach(async () => {
  await resetDatabase();
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
  await mkdir(env.STORAGE_DIR, { recursive: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
  await prisma.$disconnect();
});

type Agent = ReturnType<typeof request.agent>;

async function signedIn(target = app): Promise<Agent> {
  const agent = request.agent(target);
  await agent
    .post('/api/auth/signup')
    .send({ name: 'Test User', email: `${randomUUID()}@example.com`, password: 'correct-horse-1' })
    .expect(201);
  return agent;
}

const pdf = (label = randomUUID()) => Buffer.from(`%PDF-1.7\n% ${label}\ntrailer << >>\n%%EOF\n`);
const upload = (agent: Agent, filename = 'report.pdf', contents = pdf()) =>
  agent.post('/api/documents/upload').attach('file', contents, { filename, contentType: 'application/pdf' });

describe('configuration', () => {
  const valid = { ...process.env };

  it('refuses the public .env.example placeholder as JWT secret', () => {
    const result = envSchema.safeParse({ ...valid, JWT_SECRET: 'replace-with-a-long-random-string' });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(/placeholder/);
  });

  it('refuses a short JWT secret and accepts a long random one', () => {
    expect(envSchema.safeParse({ ...valid, JWT_SECRET: 'too-short' }).success).toBe(false);
    expect(envSchema.safeParse({ ...valid, JWT_SECRET: randomUUID() + randomUUID() }).success).toBe(true);
  });
});

describe('upload rate limit', () => {
  it('limits uploads per user, before the file is stored', async () => {
    const limited = createApp({ startProcessing, uploadRateLimitMax: 2 });
    const alice = await signedIn(limited);

    await upload(alice).expect(201);
    await upload(alice).expect(201);
    const res = await upload(alice).expect(429);

    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(await prisma.documentVersion.count()).toBe(2);
    // New versions count against the same allowance.
    const id = (await prisma.document.findFirstOrThrow()).id;
    await alice.post(`/api/documents/${id}/versions`).attach('file', pdf(), 'v2.pdf').expect(429);

    // Other users have their own allowance.
    await upload(await signedIn(limited)).expect(201);
  });
});

describe('database outage', () => {
  it('answers 503 without internal details when the database is unreachable', async () => {
    const agent = await signedIn();
    vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Can't reach database server at db:5432", {
        code: 'P1001',
        clientVersion: Prisma.prismaVersion.client,
      }),
    );

    const res = await agent.get('/api/documents').expect(503);

    expect(res.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', requestId: expect.any(String) });
    expect(JSON.stringify(res.body)).not.toMatch(/db:5432|P1001|prisma/i);
  });

  it('keeps other database errors as a generic 500', async () => {
    const agent = await signedIn();
    vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`secret_column`)', {
        code: 'P2002',
        clientVersion: Prisma.prismaVersion.client,
      }),
    );

    const res = await agent.get('/api/documents').expect(500);

    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/secret_column|P2002/);
  });
});

describe('stored files', () => {
  it('are never served over HTTP, under any path', async () => {
    const agent = await signedIn();
    await upload(agent).expect(201);
    const { storageKey } = await prisma.documentVersion.findFirstOrThrow();

    for (const path of [
      `/${storageKey}`,
      `/api/${storageKey}`,
      `/storage/${storageKey}`,
      `/api/storage/${storageKey}`,
      `/api/documents/${storageKey}`,
      `/api/documents/files/${storageKey}`,
      `/api/documents/..%2f..%2f${storageKey}`,
    ]) {
      const res = await agent.get(path);
      expect([400, 404], path).toContain(res.status);
      expect(res.text, path).not.toContain('%PDF');
    }
  });
});

describe('SQL-looking input is stored as plain data', () => {
  it('in file names, titles, questions and query strings', async () => {
    const agent = await signedIn();
    const evilName = `x'); DROP TABLE documents; --.pdf`;
    const evilTitle = `'; DELETE FROM users WHERE '1'='1`;
    const evilQuestion = `What is 1' OR '1'='1; DROP TABLE messages; --`;

    const doc = (await upload(agent, evilName).expect(201)).body.data.document;
    expect(doc.name).toBe(evilName);
    const conversation = (await agent.post('/api/chat/conversations').send({ title: evilTitle }).expect(201)).body
      .data.conversation;
    expect(conversation.title).toBe(evilTitle);
    await agent
      .post(`/api/chat/conversations/${conversation.id}/messages`)
      .send({ content: evilQuestion })
      .expect(201);
    await agent.get(`/api/documents?page=1;DROP TABLE users`).expect(400);
    await agent.get(`/api/documents/1' OR '1'='1`).expect(400);

    // Everything still exists, and was stored verbatim.
    expect(await prisma.user.count()).toBe(1);
    expect((await prisma.document.findFirstOrThrow()).name).toBe(evilName);
    expect((await prisma.message.findFirstOrThrow({ where: { role: 'USER' } })).content).toBe(evilQuestion);
  });
});
