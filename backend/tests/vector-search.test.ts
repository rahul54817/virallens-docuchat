import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { searchChunks } from '../src/services/vector-search.service.js';
import { axisVector, createDocumentWithVersion, createUser, insertChunk, resetDatabase } from './helpers/db.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

/** A user with one READY document whose active version holds the given chunks (one per axis). */
async function readyDocument(ownerId: string, axes: number[], name = 'doc.pdf') {
  const { document, version } = await createDocumentWithVersion(ownerId, name);
  await prisma.documentVersion.update({ where: { id: version.id }, data: { status: 'READY' } });
  await prisma.document.update({
    where: { id: document.id },
    data: { status: 'READY', activeVersionId: version.id },
  });
  const chunkIds: string[] = [];
  for (const [i, axis] of axes.entries()) {
    chunkIds.push(
      await insertChunk({
        ownerId,
        documentId: document.id,
        versionId: version.id,
        chunkIndex: i,
        embedding: axisVector(axis),
        content: `${name} chunk on axis ${axis}`,
        pageStart: i + 1,
      }),
    );
  }
  return { document, version, chunkIds };
}

describe('searchChunks', () => {
  it('returns the most similar chunks first, with scores and citation metadata', async () => {
    const user = await createUser();
    const { document, version, chunkIds } = await readyDocument(user.id, [0, 1, 2], 'report.pdf');

    // Query mostly along axis 1, a little along axis 0.
    const results = await searchChunks({ ownerId: user.id, embedding: axisVector(1, 0, 0.2), topK: 2 });

    expect(results.map((r) => r.chunkId)).toEqual([chunkIds[1], chunkIds[0]]);
    expect(results[0]).toMatchObject({
      documentId: document.id,
      documentName: 'report.pdf',
      versionId: version.id,
      chunkIndex: 1,
      pageStart: 2,
      pageEnd: 2,
      content: 'report.pdf chunk on axis 1',
    });
    expect(results[0]?.score).toBeGreaterThan(results[1]?.score ?? 1);
    expect(results[0]?.score).toBeLessThanOrEqual(1);
  });

  it("never returns another user's chunks, even when they match better", async () => {
    const alice = await createUser();
    const bob = await createUser();
    await readyDocument(alice.id, [5], 'alice.pdf');
    await readyDocument(bob.id, [7], 'bob.pdf');

    // The query points exactly at Bob's chunk.
    const results = await searchChunks({ ownerId: alice.id, embedding: axisVector(7), topK: 10 });

    expect(results.map((r) => r.documentName)).toEqual(['alice.pdf']);
  });

  it('ignores chunks of versions that are not the active version', async () => {
    const user = await createUser();
    const { document } = await readyDocument(user.id, [1], 'current.pdf');
    const old = await prisma.documentVersion.create({
      data: {
        documentId: document.id,
        versionNumber: 2,
        status: 'SUPERSEDED',
        originalFilename: 'old.pdf',
        storageKey: `${randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: 'c'.repeat(64),
      },
    });
    await insertChunk({
      ownerId: user.id,
      documentId: document.id,
      versionId: old.id,
      chunkIndex: 0,
      embedding: axisVector(9),
      content: 'stale text',
    });

    const results = await searchChunks({ ownerId: user.id, embedding: axisVector(9), topK: 10 });

    expect(results.map((r) => r.content)).toEqual(['current.pdf chunk on axis 1']);
  });

  it('ignores an inactive version even if it is marked READY (the active pointer decides)', async () => {
    const user = await createUser();
    const { document } = await readyDocument(user.id, [1], 'current.pdf');
    // A READY version that is not the document's active one (e.g. a state left by a bug or a race).
    const other = await prisma.documentVersion.create({
      data: {
        documentId: document.id,
        versionNumber: 2,
        status: 'READY',
        originalFilename: 'other.pdf',
        storageKey: `${randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: 'd'.repeat(64),
      },
    });
    await insertChunk({
      ownerId: user.id,
      documentId: document.id,
      versionId: other.id,
      chunkIndex: 0,
      embedding: axisVector(9),
      content: 'text from the inactive version',
    });

    const results = await searchChunks({ ownerId: user.id, embedding: axisVector(9), topK: 10 });

    expect(results.map((r) => r.content)).toEqual(['current.pdf chunk on axis 1']);
  });

  it.each([
    ['PROCESSING', 'PROCESSING'],
    ['FAILED', 'FAILED'],
    ['DELETING', 'READY'],
  ] as const)('excludes a document whose status is %s', async (documentStatus, versionStatus) => {
    const user = await createUser();
    const { document, version } = await readyDocument(user.id, [3]);
    await prisma.documentVersion.update({ where: { id: version.id }, data: { status: versionStatus } });
    await prisma.document.update({ where: { id: document.id }, data: { status: documentStatus } });

    expect(await searchChunks({ ownerId: user.id, embedding: axisVector(3), topK: 10 })).toEqual([]);
  });

  it('excludes chunks of a version that is no longer READY even if still marked active', async () => {
    const user = await createUser();
    const { version } = await readyDocument(user.id, [3]);
    await prisma.documentVersion.update({ where: { id: version.id }, data: { status: 'FAILED' } });

    expect(await searchChunks({ ownerId: user.id, embedding: axisVector(3), topK: 10 })).toEqual([]);
  });

  it('can be limited to specific documents, which still must belong to the user', async () => {
    const alice = await createUser();
    const bob = await createUser();
    const a1 = await readyDocument(alice.id, [1], 'a1.pdf');
    await readyDocument(alice.id, [1], 'a2.pdf');
    const b1 = await readyDocument(bob.id, [1], 'b1.pdf');

    const results = await searchChunks({
      ownerId: alice.id,
      embedding: axisVector(1),
      topK: 10,
      documentIds: [a1.document.id, b1.document.id],
    });

    expect(results.map((r) => r.documentName)).toEqual(['a1.pdf']);
  });

  it('returns at most topK results, across documents', async () => {
    const user = await createUser();
    await readyDocument(user.id, [1, 2, 3], 'one.pdf');
    await readyDocument(user.id, [4, 5, 6], 'two.pdf');

    const results = await searchChunks({ ownerId: user.id, embedding: axisVector(1, 4), topK: 4 });

    expect(results).toHaveLength(4);
    expect(new Set(results.map((r) => r.documentName))).toEqual(new Set(['one.pdf', 'two.pdf']));
  });

  it('returns nothing for an empty document filter or a non-positive topK', async () => {
    const user = await createUser();
    await readyDocument(user.id, [1]);

    expect(await searchChunks({ ownerId: user.id, embedding: axisVector(1), topK: 5, documentIds: [] })).toEqual([]);
    expect(await searchChunks({ ownerId: user.id, embedding: axisVector(1), topK: 0 })).toEqual([]);
  });
});
