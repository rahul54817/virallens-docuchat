import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import {
  deleteDocument,
  resumePendingDeletions,
  SOURCE_DELETED_MESSAGE,
} from '../src/modules/documents/document-deletion.service.js';
import { processVersion } from '../src/services/ingestion.service.js';
import { answerQuestion } from '../src/services/rag.service.js';
import { searchChunks } from '../src/services/vector-search.service.js';
import { countChunks, resetDatabase } from './helpers/db.js';
import { answering } from './helpers/fake-chat-model.js';
import { createFakeEmbedder, fakeEmbedding } from './helpers/fake-embedder.js';
import { buildPdf } from './helpers/pdf.js';

// Uploads are recorded, then processed explicitly with the fake embedder.
const startProcessing = vi.fn<(versionId: string) => void>();
let chatModel = answering('unused', []);
const app = createApp({
  startProcessing,
  chatRateLimitMax: 1000,
  answer: (input) =>
    answerQuestion(input, { embedder: createFakeEmbedder(), chatModel, topK: 5, relevanceThreshold: 0.2 }),
});

beforeEach(async () => {
  startProcessing.mockClear();
  await resetDatabase();
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
  await mkdir(env.STORAGE_DIR, { recursive: true });
});
afterAll(async () => {
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
  await prisma.$disconnect();
});

type Agent = ReturnType<typeof request.agent>;

async function signedIn(): Promise<{ agent: Agent; userId: string }> {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/signup')
    .send({ name: 'Test User', email: `${randomUUID()}@example.com`, password: 'correct-horse-1' })
    .expect(201);
  return { agent, userId: res.body.data.user.id as string };
}

const textPdf = (...lines: string[]) => buildPdf([{ lines }]);

/** Uploads and fully processes a PDF; returns the document id. */
async function readyDocument(agent: Agent, contents: Buffer, filename = 'policy.pdf'): Promise<string> {
  const res = await agent.post('/api/documents/upload').attach('file', contents, filename).expect(201);
  await processLatest();
  return res.body.data.document.id as string;
}

/** Processes the version most recently handed to background processing. */
async function processLatest() {
  const versionId = startProcessing.mock.calls.at(-1)?.[0];
  if (!versionId) throw new Error('nothing was queued');
  return processVersion(versionId, createFakeEmbedder());
}

const uploadVersion = (agent: Agent, documentId: string, contents: Buffer, filename = 'policy-v2.pdf') =>
  agent.post(`/api/documents/${documentId}/versions`).attach('file', contents, filename);

const search = (ownerId: string, text: string) =>
  searchChunks({ ownerId, embedding: fakeEmbedding(text), topK: 10 });

const storedFiles = () => readdir(env.STORAGE_DIR);

describe('POST /api/documents/:id/versions', () => {
  it('keeps answering from the current version until the new one is ready, then switches', async () => {
    const { agent, userId } = await signedIn();
    const id = await readyDocument(agent, await textPdf('The refund policy allows 14 days.'));

    const res = await uploadVersion(agent, id, await textPdf('The refund policy allows 30 days.')).expect(201);

    const { document } = res.body.data;
    expect(document).toMatchObject({
      status: 'READY',
      versionCount: 2,
      activeVersion: { versionNumber: 1, status: 'READY' },
      latestVersion: { versionNumber: 2, status: 'UPLOADED', originalFilename: 'policy-v2.pdf' },
    });
    expect(startProcessing).toHaveBeenLastCalledWith(document.latestVersion.id);
    // Before processing finishes, only version 1 is searchable.
    expect((await search(userId, 'refund policy days')).map((r) => r.content)).toEqual([
      'The refund policy allows 14 days.',
    ]);

    expect((await processLatest()).status).toBe('ready');

    const after = await agent.get(`/api/documents/${id}`).expect(200);
    expect(after.body.data.document.activeVersion.versionNumber).toBe(2);
    expect(after.body.data.document.versions.map((v: { status: string }) => v.status)).toEqual([
      'READY',
      'SUPERSEDED',
    ]);
    expect((await search(userId, 'refund policy days')).map((r) => r.content)).toEqual([
      'The refund policy allows 30 days.',
    ]);
    // The superseded version's chunks and embeddings are gone; its file stays as history.
    expect(await countChunks()).toBe(1);
    expect(await storedFiles()).toHaveLength(2);
  });

  it('keeps the old version active and searchable when the replacement fails', async () => {
    const { agent, userId } = await signedIn();
    const id = await readyDocument(agent, await textPdf('The refund policy allows 14 days.'));

    await uploadVersion(agent, id, await buildPdf([{ imageOnly: true }])).expect(201);
    expect(await processLatest()).toEqual({ status: 'failed', reason: 'NO_TEXT' });

    const { document } = (await agent.get(`/api/documents/${id}`).expect(200)).body.data;
    expect(document).toMatchObject({
      status: 'READY',
      activeVersion: { versionNumber: 1, status: 'READY' },
      latestVersion: { versionNumber: 2, status: 'FAILED', errorMessage: expect.stringMatching(/OCR/) },
    });
    expect((await search(userId, 'refund policy days')).map((r) => r.content)).toEqual([
      'The refund policy allows 14 days.',
    ]);
  });

  it('lets a document whose first version failed be fixed with a new version', async () => {
    const { agent } = await signedIn();
    const res = await agent
      .post('/api/documents/upload')
      .attach('file', await buildPdf([{ imageOnly: true }]), 'scan.pdf')
      .expect(201);
    await processLatest();
    const id = res.body.data.document.id;

    const upload = await uploadVersion(agent, id, await textPdf('Readable text this time.')).expect(201);
    expect(upload.body.data.document.status).toBe('PROCESSING');
    await processLatest();

    const { document } = (await agent.get(`/api/documents/${id}`).expect(200)).body.data;
    expect(document).toMatchObject({ status: 'READY', activeVersion: { versionNumber: 2 } });
  });

  it('rejects a new version while another one is still processing', async () => {
    const { agent } = await signedIn();
    const id = await readyDocument(agent, await textPdf('Version one.'));
    await uploadVersion(agent, id, await textPdf('Version two.')).expect(201);

    const res = await uploadVersion(agent, id, await textPdf('Version three.')).expect(409);

    expect(res.body.error.code).toBe('VERSION_IN_PROGRESS');
    expect(await storedFiles()).toHaveLength(2); // the rejected file was not kept
  });

  it('rejects the same file as the current version', async () => {
    const { agent } = await signedIn();
    const contents = await textPdf('Same text.');
    const id = await readyDocument(agent, contents);

    const res = await uploadVersion(agent, id, contents).expect(409);
    expect(res.body.error.code).toBe('DUPLICATE_DOCUMENT');
  });

  it('rejects files that are not PDFs', async () => {
    const { agent } = await signedIn();
    const id = await readyDocument(agent, await textPdf('Version one.'));

    await agent
      .post(`/api/documents/${id}/versions`)
      .attach('file', Buffer.from('not a pdf'), { filename: 'fake.pdf', contentType: 'application/pdf' })
      .expect(415);
    expect(await storedFiles()).toHaveLength(1);
  });

  it("returns 404 for another user's document and changes nothing", async () => {
    const owner = await signedIn();
    const intruder = await signedIn();
    const id = await readyDocument(owner.agent, await textPdf('Private text.'));

    await uploadVersion(intruder.agent, id, await textPdf('Replacement by someone else.')).expect(404);
    await uploadVersion(intruder.agent, randomUUID(), await textPdf('Nothing here.')).expect(404);

    expect(await prisma.documentVersion.count()).toBe(1);
    expect(await storedFiles()).toHaveLength(1);
  });

  it('requires authentication', async () => {
    await request(app)
      .post(`/api/documents/${randomUUID()}/versions`)
      .attach('file', await textPdf('x'), 'x.pdf')
      .expect(401);
  });
});

describe('DELETE /api/documents/:id', () => {
  it('removes the files, versions, chunks and embeddings, and redacts answers that cited it', async () => {
    const { agent, userId } = await signedIn();
    const id = await readyDocument(agent, await textPdf('The refund policy allows 14 days.'));
    await uploadVersion(agent, id, await textPdf('The refund policy allows 30 days.')).expect(201);
    await processLatest();
    const keep = await readyDocument(agent, await textPdf('Shipping takes five days.'), 'shipping.pdf');

    const conversation = (await agent.post('/api/chat/conversations').send({}).expect(201)).body.data
      .conversation.id;
    chatModel = answering('Refunds are allowed for 30 days [1].', [1]);
    await agent
      .post(`/api/chat/conversations/${conversation}/messages`)
      .send({ content: 'What is the refund policy?' })
      .expect(201);
    expect(await prisma.messageCitation.count()).toBe(1);

    await agent.delete(`/api/documents/${id}`).expect(204);

    await agent.get(`/api/documents/${id}`).expect(404);
    expect(await prisma.document.findUnique({ where: { id } })).toBeNull();
    expect(await prisma.documentVersion.count({ where: { documentId: id } })).toBe(0);
    expect(await prisma.messageCitation.count()).toBe(0);
    expect(await storedFiles()).toHaveLength(1); // only shipping.pdf is left
    expect((await search(userId, 'refund policy days')).map((r) => r.documentId)).not.toContain(id);
    expect((await search(userId, 'shipping five days')).map((r) => r.documentId)).toContain(keep);

    // The answer quoted the document, so its text is gone too; the question remains.
    const history = await agent.get(`/api/chat/conversations/${conversation}/messages`).expect(200);
    expect(history.body.data.messages).toMatchObject([
      { kind: 'question', content: 'What is the refund policy?' },
      { kind: 'source_deleted', content: SOURCE_DELETED_MESSAGE, citations: [] },
    ]);
  });

  it("returns 404 for another user's document and leaves it intact", async () => {
    const owner = await signedIn();
    const intruder = await signedIn();
    const id = await readyDocument(owner.agent, await textPdf('Private text.'));

    await intruder.agent.delete(`/api/documents/${id}`).expect(404);
    await intruder.agent.delete(`/api/documents/${randomUUID()}`).expect(404);
    await intruder.agent.delete('/api/documents/not-a-uuid').expect(400);

    expect((await owner.agent.get(`/api/documents/${id}`).expect(200)).body.data.document.status).toBe('READY');
    expect(await storedFiles()).toHaveLength(1);
  });

  it('requires authentication', async () => {
    await request(app).delete(`/api/documents/${randomUUID()}`).expect(401);
  });

  it('stops processing of a version whose document was deleted', async () => {
    const { agent } = await signedIn();
    const res = await agent.post('/api/documents/upload').attach('file', await textPdf('Text.'), 'a.pdf');
    const versionId = startProcessing.mock.calls.at(-1)?.[0] ?? '';

    await agent.delete(`/api/documents/${res.body.data.document.id}`).expect(204);

    expect(await processVersion(versionId, createFakeEmbedder())).toEqual({ status: 'skipped' });
    expect(await countChunks()).toBe(0);
  });
});

describe('a deletion that fails part-way', () => {
  it('hides the document from lists and search at once, and is finished later', async () => {
    const { agent, userId } = await signedIn();
    const id = await readyDocument(agent, await textPdf('The refund policy allows 14 days.'));
    const failingRemove = () => Promise.reject(new Error('disk unavailable'));

    await expect(deleteDocument(userId, id, failingRemove)).rejects.toMatchObject({
      statusCode: 500,
      code: 'DELETION_INCOMPLETE',
    });

    // Not yet purged, but already invisible and unsearchable.
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe('DELETING');
    expect((await agent.get('/api/documents').expect(200)).body.data.documents).toEqual([]);
    await agent.get(`/api/documents/${id}`).expect(404);
    expect(await search(userId, 'refund policy days')).toEqual([]);
    const conversation = (await agent.post('/api/chat/conversations').send({}).expect(201)).body.data
      .conversation.id;
    await agent
      .post(`/api/chat/conversations/${conversation}/messages`)
      .send({ content: 'Refund policy?', documentIds: [id] })
      .expect(404);

    // The startup sweep finishes it.
    expect(await resumePendingDeletions()).toBe(1);
    expect(await prisma.document.findUnique({ where: { id } })).toBeNull();
    expect(await storedFiles()).toEqual([]);
    expect(await countChunks()).toBe(0);
  });
});
