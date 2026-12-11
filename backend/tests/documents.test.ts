import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { resetDatabase } from './helpers/db.js';

// Processing is replaced by a recorder: these tests cover the upload itself (see ingestion.test.ts).
const startProcessing = vi.fn<(versionId: string) => void>();
const app = createApp({ startProcessing });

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

/** A minimal file with a PDF header. Unique per call, so duplicate detection doesn't interfere. */
function pdfBytes(label: string = randomUUID()): Buffer {
  return Buffer.from(`%PDF-1.7\n% ${label}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n`);
}

/** A logged-in client: the agent keeps the session cookie between requests. */
async function signedInAgent(email = `${randomUUID()}@example.com`) {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/signup')
    .send({ name: 'Test User', email, password: 'correct-horse-1' })
    .expect(201);
  return agent;
}

function uploadPdf(
  agent: ReturnType<typeof request.agent>,
  contents = pdfBytes(),
  filename = 'report.pdf',
  contentType = 'application/pdf',
) {
  return agent.post('/api/documents/upload').attach('file', contents, { filename, contentType });
}

const storedFiles = () => readdir(env.STORAGE_DIR);

describe('POST /api/documents/upload', () => {
  it('stores the PDF privately under a generated name and creates the document with version 1', async () => {
    const agent = await signedInAgent();
    const contents = pdfBytes();

    const res = await uploadPdf(agent, contents, 'Quarterly Report.pdf');

    expect(res.status).toBe(201);
    const { document } = res.body.data;
    expect(document).toMatchObject({
      name: 'Quarterly Report.pdf',
      status: 'PROCESSING',
      activeVersion: null,
      versionCount: 1,
      latestVersion: { versionNumber: 1, status: 'UPLOADED', sizeBytes: contents.length, pageCount: null },
    });
    expect(document.versions).toHaveLength(1);

    // Storage details never reach the client.
    const body = JSON.stringify(res.body);
    expect(body).not.toMatch(/storageKey|sha256|storage|[A-Za-z]:\\|\/tmp\//);

    const version = await prisma.documentVersion.findFirstOrThrow({
      where: { documentId: document.id },
    });
    expect(version.storageKey).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(await storedFiles()).toEqual([version.storageKey]);
    expect(await readFile(path.join(env.STORAGE_DIR, version.storageKey))).toEqual(contents);

    // Processing starts in the background for exactly the new version.
    expect(startProcessing).toHaveBeenCalledExactlyOnceWith(version.id);
  });

  it('takes the owner from the session, never from the request', async () => {
    const victim = await signedInAgent('victim@example.com');
    const victimId = (await victim.get('/api/auth/me')).body.data.user.id as string;
    const attacker = await signedInAgent('attacker@example.com');

    const res = await attacker
      .post('/api/documents/upload')
      .field('ownerId', victimId)
      .attach('file', pdfBytes(), { filename: 'x.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    const stored = await prisma.document.findUniqueOrThrow({ where: { id: res.body.data.document.id } });
    expect(stored.ownerId).not.toBe(victimId);
  });

  it('requires authentication and stores nothing', async () => {
    const res = await request(app)
      .post('/api/documents/upload')
      .attach('file', pdfBytes(), { filename: 'a.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(401);
    expect(await storedFiles()).toEqual([]);
  });

  it('rejects a non-PDF MIME type with 415', async () => {
    const agent = await signedInAgent();
    const res = await uploadPdf(agent, Buffer.from('hello'), 'notes.txt', 'text/plain');

    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect(await prisma.document.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
    expect(startProcessing).not.toHaveBeenCalled();
  });

  it('rejects a file that claims to be a PDF but lacks the %PDF- signature', async () => {
    const agent = await signedInAgent();
    const fake = Buffer.from('MZ\x90\x00 this is an executable pretending to be a PDF');
    const res = await uploadPdf(agent, fake, 'invoice.pdf');

    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect(await prisma.document.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  it('rejects an empty file', async () => {
    const agent = await signedInAgent();
    const res = await uploadPdf(agent, Buffer.alloc(0), 'empty.pdf');

    expect(res.status).toBe(400);
    expect(await storedFiles()).toEqual([]);
  });

  it(`rejects a file over MAX_UPLOAD_MB with 413`, async () => {
    const agent = await signedInAgent();
    const tooBig = Buffer.concat([pdfBytes(), Buffer.alloc(env.MAX_UPLOAD_MB * 1024 * 1024)]);

    const res = await uploadPdf(agent, tooBig, 'big.pdf');

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    expect(await prisma.document.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  it('rejects a request without a file', async () => {
    const agent = await signedInAgent();
    const res = await agent.post('/api/documents/upload').field('note', 'no file here');

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/"file" field/);
  });

  it('rejects more than one file, or a file in another field', async () => {
    const agent = await signedInAgent();
    const two = await agent
      .post('/api/documents/upload')
      .attach('file', pdfBytes(), { filename: 'a.pdf', contentType: 'application/pdf' })
      .attach('file', pdfBytes(), { filename: 'b.pdf', contentType: 'application/pdf' });
    const wrongField = await agent
      .post('/api/documents/upload')
      .attach('document', pdfBytes(), { filename: 'a.pdf', contentType: 'application/pdf' });

    expect(two.status).toBe(400);
    expect(wrongField.status).toBe(400);
    expect(await prisma.document.count()).toBe(0);
  });

  it('ignores directory parts in the file name (no path traversal)', async () => {
    const agent = await signedInAgent();
    const res = await uploadPdf(agent, pdfBytes(), '../../../etc/evil.pdf');

    expect(res.status).toBe(201);
    expect(res.body.data.document.name).toBe('evil.pdf');
    const [file] = await storedFiles();
    expect(file).toMatch(/^[0-9a-f-]{36}\.pdf$/);
  });

  it('keeps non-ASCII file names intact', async () => {
    const agent = await signedInAgent();
    const res = await uploadPdf(agent, pdfBytes(), 'Résumé – 東京 2026.pdf');

    expect(res.status).toBe(201);
    expect(res.body.data.document.name).toBe('Résumé – 東京 2026.pdf');
  });

  it('rejects a file the user already uploaded, but lets another user upload it', async () => {
    const alice = await signedInAgent();
    const bob = await signedInAgent();
    const contents = pdfBytes('shared');

    const first = await uploadPdf(alice, contents, 'first.pdf');
    const again = await uploadPdf(alice, contents, 'renamed.pdf');
    const byBob = await uploadPdf(bob, contents, 'bob.pdf');

    expect(first.status).toBe(201);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: 'DUPLICATE_DOCUMENT',
      details: { documentId: first.body.data.document.id },
    });
    expect(byBob.status).toBe(201);
    expect(await storedFiles()).toHaveLength(2);
  });

  it('allows re-uploading a file whose earlier upload failed', async () => {
    const agent = await signedInAgent();
    const contents = pdfBytes();
    const first = await uploadPdf(agent, contents);
    await prisma.documentVersion.updateMany({
      where: { documentId: first.body.data.document.id },
      data: { status: 'FAILED' },
    });

    const retry = await uploadPdf(agent, contents);

    expect(retry.status).toBe(201);
  });

  it('removes the stored file if the database insert fails', async () => {
    const agent = await signedInAgent();
    const spy = vi.spyOn(prisma.document, 'create').mockRejectedValueOnce(new Error('db down'));
    try {
      const res = await uploadPdf(agent);

      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toMatch(/db down/);
      expect(await storedFiles()).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('rejects an upload from a foreign origin (CSRF)', async () => {
    const agent = await signedInAgent();
    const res = await uploadPdf(agent).set('Origin', 'https://evil.example');

    expect(res.status).toBe(403);
    expect(await storedFiles()).toEqual([]);
  });
});

describe('GET /api/documents', () => {
  it("lists only the user's own documents, newest first, without storage details", async () => {
    const alice = await signedInAgent();
    const bob = await signedInAgent();
    await uploadPdf(alice, pdfBytes(), 'older.pdf').expect(201);
    await uploadPdf(alice, pdfBytes(), 'newer.pdf').expect(201);
    await uploadPdf(bob, pdfBytes(), 'bobs.pdf').expect(201);

    const res = await alice.get('/api/documents');

    expect(res.status).toBe(200);
    expect(res.body.data.documents.map((d: { name: string }) => d.name)).toEqual([
      'newer.pdf',
      'older.pdf',
    ]);
    expect(res.body.data.pagination).toEqual({ page: 1, pageSize: 20, total: 2 });
    expect(JSON.stringify(res.body)).not.toMatch(/storageKey|sha256/);
  });

  it('paginates', async () => {
    const agent = await signedInAgent();
    for (const name of ['a.pdf', 'b.pdf', 'c.pdf']) {
      await uploadPdf(agent, pdfBytes(), name).expect(201);
    }

    const page2 = await agent.get('/api/documents?page=2&pageSize=2');

    expect(page2.status).toBe(200);
    expect(page2.body.data.documents.map((d: { name: string }) => d.name)).toEqual(['a.pdf']);
    expect(page2.body.data.pagination).toEqual({ page: 2, pageSize: 2, total: 3 });
  });

  it('rejects invalid pagination values', async () => {
    const agent = await signedInAgent();
    const res = await agent.get('/api/documents?pageSize=1000');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it("filters by status, still only within the user's own documents", async () => {
    const alice = await signedInAgent();
    const bob = await signedInAgent();
    const ready = (await uploadPdf(alice, pdfBytes(), 'ready.pdf').expect(201)).body.data.document.id;
    await uploadPdf(alice, pdfBytes(), 'pending.pdf').expect(201);
    const bobs = (await uploadPdf(bob, pdfBytes(), 'bobs.pdf').expect(201)).body.data.document.id;
    await prisma.document.updateMany({ where: { id: { in: [ready, bobs] } }, data: { status: 'READY' } });

    const res = await alice.get('/api/documents?status=READY').expect(200);

    expect(res.body.data.documents.map((d: { name: string }) => d.name)).toEqual(['ready.pdf']);
    expect(res.body.data.pagination.total).toBe(1);
    // Documents being deleted can't be requested by status.
    await alice.get('/api/documents?status=DELETING').expect(400);
  });

  it('hides documents that are being deleted', async () => {
    const agent = await signedInAgent();
    const upload = await uploadPdf(agent).expect(201);
    await prisma.document.update({
      where: { id: upload.body.data.document.id },
      data: { status: 'DELETING' },
    });

    const res = await agent.get('/api/documents');

    expect(res.body.data.documents).toEqual([]);
    expect(res.body.data.pagination.total).toBe(0);
  });

  it('requires authentication', async () => {
    const res = await request(app).get('/api/documents');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/documents/:id', () => {
  it('returns the document with its versions', async () => {
    const agent = await signedInAgent();
    const upload = await uploadPdf(agent, pdfBytes(), 'spec.pdf').expect(201);
    const id = upload.body.data.document.id as string;

    const res = await agent.get(`/api/documents/${id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.document).toMatchObject({ id, name: 'spec.pdf' });
    expect(res.body.data.document.versions).toHaveLength(1);
  });

  it("returns 404 for another user's document, the same as for a missing one", async () => {
    const alice = await signedInAgent();
    const bob = await signedInAgent();
    const upload = await uploadPdf(alice).expect(201);

    const othersDoc = await bob.get(`/api/documents/${upload.body.data.document.id}`);
    const missing = await bob.get(`/api/documents/${randomUUID()}`);

    expect(othersDoc.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(othersDoc.body.error.message).toBe(missing.body.error.message);
  });

  it('returns 404 for a document being deleted', async () => {
    const agent = await signedInAgent();
    const upload = await uploadPdf(agent).expect(201);
    const id = upload.body.data.document.id as string;
    await prisma.document.update({ where: { id }, data: { status: 'DELETING' } });

    const res = await agent.get(`/api/documents/${id}`);
    expect(res.status).toBe(404);
  });

  it('rejects a malformed id with 400', async () => {
    const agent = await signedInAgent();
    const res = await agent.get('/api/documents/not-a-uuid');
    expect(res.status).toBe(400);
  });
});
