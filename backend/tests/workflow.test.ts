import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { processVersion } from '../src/services/ingestion.service.js';
import { answerQuestion, NO_ANSWER_MESSAGE } from '../src/services/rag.service.js';
import { resetDatabase } from './helpers/db.js';
import { createFakeChatModel, userMessage } from './helpers/fake-chat-model.js';
import { createFakeEmbedder } from './helpers/fake-embedder.js';
import { buildPdf } from './helpers/pdf.js';

/**
 * The main product workflow end to end, through the HTTP API, with real PDFs, real ingestion and
 * vector search, and fake AI services. Every response body is checked for leaked internals.
 */

const queued: string[] = [];
// Stands in for a model that follows the rules: it answers the refund question from source 1, and
// reports insufficient context for anything else, even when a source was retrieved.
const chatModel = createFakeChatModel((messages) =>
  userMessage(messages).includes('BEGIN SOURCE 1 ') && userMessage(messages).includes('How many days are refunds allowed?')
    ? { status: 'answered', answer: 'According to the document, refunds are allowed for 30 days [1].', sources: [1] }
    : { status: 'insufficient_context', answer: '', sources: [] },
);
const app = createApp({
  startProcessing: (versionId) => queued.push(versionId),
  answer: (input) =>
    answerQuestion(input, { embedder: createFakeEmbedder(), chatModel, topK: 5, relevanceThreshold: 0.2 }),
});

beforeEach(async () => {
  queued.length = 0;
  await resetDatabase();
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
  await mkdir(env.STORAGE_DIR, { recursive: true });
});
afterAll(async () => {
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
  await prisma.$disconnect();
});

const bodies: string[] = [];
/** Records every response body so the test can check none of them leaks internals. */
function seen(res: Response): Response {
  bodies.push(JSON.stringify(res.body ?? null) + res.text);
  return res;
}

async function signUp(email: string): Promise<ReturnType<typeof request.agent>> {
  const agent = request.agent(app);
  seen(await agent.post('/api/auth/signup').send({ name: 'User', email, password: 'correct-horse-1' }).expect(201));
  return agent;
}

async function processQueued(): Promise<void> {
  for (const id of queued.splice(0)) await processVersion(id, createFakeEmbedder());
}

describe('key workflow', () => {
  it('signup → upload → processing → cited answer → refusal → privacy → deletion', async () => {
    const alice = await signUp(`alice-${randomUUID()}@example.com`);
    const bob = await signUp(`bob-${randomUUID()}@example.com`);

    // Upload: processing starts in the background, the document isn't searchable yet.
    const report = await buildPdf([
      { lines: ['Customer handbook', '', 'Shipping takes five business days.'] },
      { lines: ['Refund policy', '', 'Refunds are allowed within 30 days of purchase.'] },
    ]);
    const uploaded = seen(
      await alice.post('/api/documents/upload').attach('file', report, 'Handbook.pdf').expect(201),
    ).body.data.document;
    expect(uploaded).toMatchObject({ name: 'Handbook.pdf', status: 'PROCESSING' });

    await processQueued();
    const ready = seen(await alice.get(`/api/documents/${uploaded.id}`).expect(200)).body.data.document;
    expect(ready).toMatchObject({ status: 'READY', activeVersion: { versionNumber: 1, pageCount: 2 } });

    // A question the document answers: cited answer pointing at the right page.
    const conversation = seen(await alice.post('/api/chat/conversations').send({}).expect(201)).body.data
      .conversation.id;
    const answered = seen(
      await alice
        .post(`/api/chat/conversations/${conversation}/messages`)
        .send({ content: 'How many days are refunds allowed?' })
        .expect(201),
    ).body.data.messages[1];
    expect(answered).toMatchObject({ kind: 'answer' });
    expect(answered.citations).toEqual([
      expect.objectContaining({
        label: 1,
        documentId: uploaded.id,
        documentName: 'Handbook.pdf',
        // A short document is one chunk, so the citation spans both pages.
        pageStart: 1,
        pageEnd: 2,
        excerpt: expect.stringContaining('Refunds are allowed within 30 days'),
      }),
    ]);

    // A question the documents don't cover: an honest refusal, no citations.
    const refused = seen(
      await alice
        .post(`/api/chat/conversations/${conversation}/messages`)
        .send({ content: 'Who is the chief executive officer?' })
        .expect(201),
    ).body.data.messages[1];
    expect(refused).toMatchObject({ kind: 'no_answer', content: NO_ANSWER_MESSAGE, citations: [] });

    // Privacy: Bob sees none of Alice's data and can't retrieve from her document.
    expect(seen(await bob.get('/api/documents').expect(200)).body.data.documents).toEqual([]);
    seen(await bob.get(`/api/documents/${uploaded.id}`).expect(404));
    seen(await bob.get(`/api/chat/conversations/${conversation}/messages`).expect(404));
    seen(await bob.delete(`/api/documents/${uploaded.id}`).expect(404));
    const bobsConversation = seen(await bob.post('/api/chat/conversations').send({}).expect(201)).body.data
      .conversation.id;
    const bobsAnswer = seen(
      await bob
        .post(`/api/chat/conversations/${bobsConversation}/messages`)
        .send({ content: 'How many days are refunds allowed?' })
        .expect(201),
    ).body.data.messages[1];
    expect(bobsAnswer).toMatchObject({ kind: 'no_answer', citations: [] });

    // Deletion: the document stops answering and its derived data is gone.
    seen(await alice.delete(`/api/documents/${uploaded.id}`).expect(204));
    const after = seen(
      await alice
        .post(`/api/chat/conversations/${conversation}/messages`)
        .send({ content: 'How many days are refunds allowed?' })
        .expect(201),
    ).body.data.messages[1];
    expect(after).toMatchObject({ kind: 'no_answer', citations: [] });
    const history = seen(await alice.get(`/api/chat/conversations/${conversation}/messages`).expect(200)).body.data
      .messages;
    expect(history.map((m: { kind: string }) => m.kind)).toEqual([
      'question',
      'source_deleted',
      'question',
      'no_answer',
      'question',
      'no_answer',
    ]);
    expect(await prisma.documentChunk.count()).toBe(0);

    // No response at any step exposed internals.
    const leaks = [env.STORAGE_DIR, env.JWT_SECRET, env.OPENAI_API_KEY, 'storageKey', 'sha256', 'passwordHash', '$2b$', 'stack'];
    for (const body of bodies) {
      for (const leak of leaks) expect(body).not.toContain(leak);
    }
  });
});
