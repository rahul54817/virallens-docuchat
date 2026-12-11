import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { createIngestionQueue } from '../src/services/ingestion-queue.js';
import { processVersion, resumePendingIngestion } from '../src/services/ingestion.service.js';
import { saveFile } from '../src/services/storage.service.js';
import { createUser, resetDatabase } from './helpers/db.js';
import { buildPdf } from './helpers/pdf.js';

beforeEach(async () => {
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
  it('extracts and chunks a PDF, recording the page count', async () => {
    const pdf = await buildPdf([
      { lines: ['Revenue grew by twelve percent in 2026.'] },
      { blank: true },
      { lines: ['The board approved a new dividend policy.'] },
    ]);
    const { version } = await uploadedVersion(pdf);

    const outcome = await processVersion(version.id);

    expect(outcome.status).toBe('chunked');
    if (outcome.status !== 'chunked') return;
    expect(outcome.pageCount).toBe(3);
    expect(outcome.chunks).toHaveLength(1);
    expect(outcome.chunks[0]).toMatchObject({ pageStart: 1, pageEnd: 3 });
    expect(outcome.chunks[0]?.content).toContain('dividend policy');

    const stored = await loadVersion(version.id);
    expect(stored.pageCount).toBe(3);
    // Stays PROCESSING until embeddings are stored (Phase 8); it is not READY yet.
    expect(stored.status).toBe('PROCESSING');
  });

  it('fails a PDF without extractable text with an OCR message, and fails the document', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ imageOnly: true }]));

    const outcome = await processVersion(version.id);

    expect(outcome).toEqual({ status: 'failed', reason: 'NO_TEXT' });
    const stored = await loadVersion(version.id);
    expect(stored.status).toBe('FAILED');
    expect(stored.errorMessage).toMatch(/no extractable text.*OCR/i);
    expect(stored.processedAt).not.toBeNull();
    expect((await loadDocument(document.id)).status).toBe('FAILED');
  });

  it('fails a damaged PDF with a safe message', async () => {
    const { version } = await uploadedVersion(Buffer.from('%PDF-1.7\ngarbage that is not a pdf\n'));

    const outcome = await processVersion(version.id);

    expect(outcome).toEqual({ status: 'failed', reason: 'INVALID_PDF' });
    expect((await loadVersion(version.id)).errorMessage).toBe(
      'This file could not be read as a PDF. It may be damaged.',
    );
  });

  it('fails with a generic message (no internals) when the stored file is missing', async () => {
    const { version } = await uploadedVersion(await buildPdf([{ lines: ['x'] }]));
    await rm(env.STORAGE_DIR, { recursive: true, force: true });

    const outcome = await processVersion(version.id);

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

    await processVersion(version.id);

    const stored = await loadDocument(document.id);
    expect(stored.status).toBe('READY');
    expect(stored.activeVersionId).toBe(active.id);
  });

  it('does nothing for a version that is not UPLOADED (no double processing)', async () => {
    const { version } = await uploadedVersion(await buildPdf([{ lines: ['x'] }]));
    await prisma.documentVersion.update({ where: { id: version.id }, data: { status: 'PROCESSING' } });

    expect(await processVersion(version.id)).toEqual({ status: 'skipped' });
  });

  it('does nothing for a document that is being deleted', async () => {
    const { document, version } = await uploadedVersion(await buildPdf([{ lines: ['x'] }]));
    await prisma.document.update({ where: { id: document.id }, data: { status: 'DELETING' } });

    expect(await processVersion(version.id)).toEqual({ status: 'skipped' });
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
