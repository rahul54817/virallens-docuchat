import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { createIngestionQueue } from '../src/services/ingestion-queue.js';
import { processVersion, resumePendingIngestion } from '../src/services/ingestion.service.js';
import { EmbeddingError } from '../src/services/embedding.service.js';
import { saveFile } from '../src/services/storage.service.js';
import { searchChunks } from '../src/services/vector-search.service.js';
import { countChunks, createUser, insertChunk, resetDatabase } from './helpers/db.js';
import {
  createFailingEmbedder,
  createFakeEmbedder,
  fakeEmbedding,
  type RecordingEmbedder,
} from './helpers/fake-embedder.js';
import { buildPdf } from './helpers/pdf.js';

let embedder: RecordingEmbedder;

beforeEach(async () => {
  embedder = createFakeEmbedder();
  await resetDatabase();
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
});
afterAll(async () => {
  await rm(env.STORAGE_DIR, { recursive: true, force: true });
  await prisma.$disconnect();
});

/** Stores a file and creates a document whose only version is UPLOADED, as an upload does. */
async function uploadedVersion(contents: Buffer) {
  const owner = await createUser();
  const storageKey = await saveFile(contents);
  const document = await prisma.document.create({
    data: {
      ownerId: owner.id,
      name: 'test.pdf',
      versions: {
        create: {
          versionNumber: 1,
          originalFilename: 'test.pdf',
          storageKey,
          mimeType: 'application/pdf',
          sizeBytes: contents.length,
          sha256: createHash('sha256').update(contents).digest('hex'),
        },
      },
    },
    include: { versions: true },
  });
  const version = document.versions[0];
  if (!version) throw new Error('version not created');
  return { document, version };
}

const loadVersion = (id: string) => prisma.documentVersion.findUniqueOrThrow({ where: { id } });
const loadDocument = (id: string) => prisma.document.findUniqueOrThrow({ where: { id } });

describe('processVersion', () => {
  it('extracts, chunks, embeds and stores a PDF, then makes it the active READY version', async () => {
    const pdf = await buildPdf([
      { lines: ['Revenue grew by twelve percent in 2026.'] },
      { blank: true },
      { lines: ['The board approved a new dividend policy.'] },
    ]);
    const { document, version } = await uploadedVersion(pdf);

    const outcome = await processVersion(version.id, embedder);

    expect(outcome).toEqual({ status: 'ready', pageCount: 3, chunkCount: 1 });
    // Exactly the chunk text is sent for embedding.
    expect(embedder.calls).toHaveLength(1);
    expect(embedder.calls[0]?.[0]).toContain('dividend policy');

    const storedVersion = await loadVersion(version.id);
    expect(storedVersion).toMatchObject({ status: 'READY', pageCount: 3, errorMessage: null });
    expect(storedVersion.processedAt).not.toBeNull();
    const storedDocument = await loadDocument(document.id);
    expect(storedDocument).toMatchObject({ status: 'READY', activeVersionId: version.id });

    const chunks = await prisma.$queryRaw<
      { owner_id: string; page_start: number; page_end: number; dims: number; content: string }[]
    >`SELECT owner_id, page_start, page_end, vector_dims(embedding) AS dims, content
       FROM document_chunks WHERE version_id = ${version.id}::uuid`;
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      owner_id: document.ownerId,
      page_start: 1,
      page_end: 3,
      dims: env.EMBEDDING_DIMENSIONS,
    });
  });

  it('makes the new version searchable', async () => {
    const { document, version } = await uploadedVersion(
      await buildPdf([{ lines: ['The board approved a new dividend policy.'] }]),
    );
    await processVersion(version.id, embedder);

    const results = await searchChunks({
      ownerId: document.ownerId,
      embedding: fakeEmbedding('dividend policy'),
      topK: 5,
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ documentId: document.id, versionId: version.id, pageStart: 1 });
  });

  it('replaces chunks left by an earlier, interrupted attempt instead of duplicating them', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ lines: ['Fresh content.'] }]));
    await insertChunk({
      ownerId: document.ownerId,
      documentId: document.id,
      versionId: version.id,
      chunkIndex: 0,
      embedding: fakeEmbedding('stale'),
      content: 'stale chunk from a crashed run',
    });

    await processVersion(version.id, embedder);

    const contents = await prisma.documentChunk.findMany({ where: { versionId: version.id }, select: { content: true } });
    expect(contents).toEqual([{ content: 'Fresh content.' }]);
  });

  it('fails the version and stores nothing when embedding fails', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ lines: ['Some text.'] }]));

    const outcome = await processVersion(
      version.id,
      createFailingEmbedder(new EmbeddingError('Embeddings request failed: RateLimitError (HTTP 429)')),
    );

    expect(outcome).toEqual({ status: 'failed', reason: 'EMBEDDING_FAILED' });
    const stored = await loadVersion(version.id);
    expect(stored.status).toBe('FAILED');
    expect(stored.errorMessage).toMatch(/could not index this PDF/);
    expect(stored.errorMessage).not.toMatch(/429|RateLimit/);
    expect((await loadDocument(document.id)).status).toBe('FAILED');
    expect(await countChunks()).toBe(0);
  });

  it('stores nothing if the document is deleted while it is being embedded', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ lines: ['Some text.'] }]));
    const deletingEmbedder = createFakeEmbedder(async () => {
      await prisma.document.update({ where: { id: document.id }, data: { status: 'DELETING' } });
    });

    const outcome = await processVersion(version.id, deletingEmbedder);

    expect(outcome).toEqual({ status: 'aborted' });
    expect(await countChunks()).toBe(0);
    expect((await loadDocument(document.id)).activeVersionId).toBeNull();
  });

  it('switches the active version and supersedes the old one, which stops being searchable', async () => {
    const v1 = await uploadedVersion(await buildPdf([{ lines: ['The old refund policy allows 14 days.'] }]));
    await processVersion(v1.version.id, embedder);
    const v2Contents = await buildPdf([{ lines: ['The new refund policy allows 30 days.'] }]);
    const v2 = await prisma.documentVersion.create({
      data: {
        documentId: v1.document.id,
        versionNumber: 2,
        originalFilename: 'test-v2.pdf',
        storageKey: await saveFile(v2Contents),
        mimeType: 'application/pdf',
        sizeBytes: v2Contents.length,
        sha256: createHash('sha256').update(v2Contents).digest('hex'),
      },
    });

    expect((await processVersion(v2.id, embedder)).status).toBe('ready');

    expect((await loadVersion(v1.version.id)).status).toBe('SUPERSEDED');
    expect((await loadDocument(v1.document.id)).activeVersionId).toBe(v2.id);
    const results = await searchChunks({
      ownerId: v1.document.ownerId,
      embedding: fakeEmbedding('refund policy days'),
      topK: 10,
    });
    expect(results.map((r) => r.content)).toEqual(['The new refund policy allows 30 days.']);
  });

  it('fails a PDF without extractable text with an OCR message, and fails the document', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ imageOnly: true }]));

    const outcome = await processVersion(version.id, embedder);

    expect(outcome).toEqual({ status: 'failed', reason: 'NO_TEXT' });
    const stored = await loadVersion(version.id);
    expect(stored.status).toBe('FAILED');
    expect(stored.errorMessage).toMatch(/no extractable text.*OCR/i);
    expect(stored.processedAt).not.toBeNull();
    expect((await loadDocument(document.id)).status).toBe('FAILED');
  });

  it('fails a damaged PDF with a safe message', async () => {
    const { version } = await uploadedVersion(Buffer.from('%PDF-1.7\ngarbage that is not a pdf\n'));

    const outcome = await processVersion(version.id, embedder);

    expect(outcome).toEqual({ status: 'failed', reason: 'INVALID_PDF' });
    expect((await loadVersion(version.id)).errorMessage).toBe(
      'This file could not be read as a PDF. It may be damaged.',
    );
  });

  it('fails with a generic message (no internals) when the stored file is missing', async () => {
    const { version } = await uploadedVersion(await buildPdf([{ lines: ['x'] }]));
    await rm(env.STORAGE_DIR, { recursive: true, force: true });

    const outcome = await processVersion(version.id, embedder);

    expect(outcome).toEqual({ status: 'failed', reason: 'INTERNAL' });
    const stored = await loadVersion(version.id);
    expect(stored.errorMessage).not.toMatch(/ENOENT|storage|\.pdf/);
  });

  it('keeps a document with an active version READY when a new version fails', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ imageOnly: true }]));
    // Simulate an earlier, already-active version.
    await prisma.documentVersion.update({ where: { id: version.id }, data: { versionNumber: 2 } });
    const active = await prisma.documentVersion.create({
      data: {
        documentId: document.id,
        versionNumber: 1,
        status: 'READY',
        originalFilename: 'v1.pdf',
        storageKey: '00000000-0000-4000-8000-000000000001.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        sha256: 'b'.repeat(64),
      },
    });
    await prisma.document.update({
      where: { id: document.id },
      data: { status: 'READY', activeVersionId: active.id },
    });

    await processVersion(version.id, embedder);

    const stored = await loadDocument(document.id);
    expect(stored.status).toBe('READY');
    expect(stored.activeVersionId).toBe(active.id);
  });

  it('does nothing for a version that is not UPLOADED (no double processing)', async () => {
    const { version } = await uploadedVersion(await buildPdf([{ lines: ['x'] }]));
    await prisma.documentVersion.update({ where: { id: version.id }, data: { status: 'PROCESSING' } });

    expect(await processVersion(version.id, embedder)).toEqual({ status: 'skipped' });
  });

  it('does nothing for a document that is being deleted', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ lines: ['x'] }]));
    await prisma.document.update({ where: { id: document.id }, data: { status: 'DELETING' } });

    expect(await processVersion(version.id, embedder)).toEqual({ status: 'skipped' });
    expect((await loadVersion(version.id)).status).toBe('UPLOADED');
  });
});

describe('resumePendingIngestion', () => {
  it('re-queues versions left UPLOADED or PROCESSING by a restart, but not finished ones', async () => {
    const uploaded = await uploadedVersion(await buildPdf([{ lines: ['a'] }]));
    const interrupted = await uploadedVersion(await buildPdf([{ lines: ['b'] }]));
    const failed = await uploadedVersion(await buildPdf([{ lines: ['c'] }]));
    await prisma.documentVersion.update({ where: { id: interrupted.version.id }, data: { status: 'PROCESSING' } });
    await prisma.documentVersion.update({ where: { id: failed.version.id }, data: { status: 'FAILED' } });

    const queued: string[] = [];
    const count = await resumePendingIngestion((id) => queued.push(id));

    expect(count).toBe(2);
    expect(queued.sort()).toEqual([uploaded.version.id, interrupted.version.id].sort());
    expect((await loadVersion(interrupted.version.id)).status).toBe('UPLOADED');
  });
});

describe('createIngestionQueue', () => {
  it('runs jobs with bounded concurrency and ignores duplicate ids', async () => {
    let running = 0;
    let maxRunning = 0;
    const processed: string[] = [];
    const queue = createIngestionQueue({
      concurrency: 2,
      process: async (id) => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 10));
        processed.push(id);
        running -= 1;
      },
    });

    for (const id of ['a', 'b', 'a', 'c', 'd']) queue.enqueue(id);
    await queue.onIdle();

    expect(processed.sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(maxRunning).toBe(2);
  });

  it('keeps going after a job throws', async () => {
    const processed: string[] = [];
    const queue = createIngestionQueue({
      concurrency: 1,
      process: async (id) => {
        if (id === 'bad') throw new Error('boom');
        processed.push(id);
      },
    });

    queue.enqueue('bad');
    queue.enqueue('good');
    await queue.onIdle();

    expect(processed).toEqual(['good']);
  });
});
