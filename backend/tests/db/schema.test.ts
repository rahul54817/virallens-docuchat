import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/db/prisma.js';
import {
  axisVector,
  countChunks,
  createDocumentWithVersion,
  createUser,
  insertChunk,
  resetDatabase,
} from '../helpers/db.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe('pgvector', () => {
  it('orders chunks by cosine similarity', async () => {
    const user = await createUser();
    const { document, version } = await createDocumentWithVersion(user.id);
    const base = { ownerId: user.id, documentId: document.id, versionId: version.id };
    const exact = await insertChunk({ ...base, chunkIndex: 0, embedding: axisVector(0) });
    const close = await insertChunk({ ...base, chunkIndex: 1, embedding: axisVector(0, 1, 0.3) });
    const unrelated = await insertChunk({ ...base, chunkIndex: 2, embedding: axisVector(5) });

    const query = `[${axisVector(0).join(',')}]`;
    const rows = await prisma.$queryRaw<{ id: string; score: number }[]>`
      SELECT id, 1 - (embedding <=> ${query}::vector) AS score
      FROM document_chunks
      WHERE owner_id = ${user.id}::uuid
      ORDER BY embedding <=> ${query}::vector`;

    expect(rows.map((r) => r.id)).toEqual([exact, close, unrelated]);
    expect(rows[0]?.score).toBeCloseTo(1, 5);
    expect(rows[2]?.score).toBeCloseTo(0, 5);
  });
});

describe('ownership integrity', () => {
  it("rejects a chunk whose owner is not the document's owner", async () => {
    const alice = await createUser();
    const bob = await createUser();
    const { document, version } = await createDocumentWithVersion(alice.id);

    await expect(
      insertChunk({
        ownerId: bob.id,
        documentId: document.id,
        versionId: version.id,
        chunkIndex: 0,
        embedding: axisVector(0),
      }),
    ).rejects.toThrow(/document_chunks_document_id_owner_id_fkey/);
  });

  it('rejects a chunk attached to a version of a different document', async () => {
    const user = await createUser();
    const first = await createDocumentWithVersion(user.id, 'a.pdf');
    const second = await createDocumentWithVersion(user.id, 'b.pdf');

    await expect(
      insertChunk({
        ownerId: user.id,
        documentId: first.document.id,
        versionId: second.version.id,
        chunkIndex: 0,
        embedding: axisVector(0),
      }),
    ).rejects.toThrow(/document_chunks_version_id_document_id_fkey/);
  });
});

describe('constraints', () => {
  it('rejects inserting the same chunk index twice for a version (idempotent retries)', async () => {
    const user = await createUser();
    const { document, version } = await createDocumentWithVersion(user.id);
    const chunk = { ownerId: user.id, documentId: document.id, versionId: version.id, chunkIndex: 0, embedding: axisVector(0) };

    await insertChunk(chunk);
    await expect(insertChunk(chunk)).rejects.toThrow(/document_chunks_version_id_chunk_index_key/);
  });

  it('rejects page numbers below 1', async () => {
    const user = await createUser();
    const { document, version } = await createDocumentWithVersion(user.id);

    await expect(
      insertChunk({
        ownerId: user.id,
        documentId: document.id,
        versionId: version.id,
        chunkIndex: 0,
        embedding: axisVector(0),
        pageStart: 0,
      }),
    ).rejects.toThrow(/document_chunks_pages_chk/);
  });

  it('rejects emails that are not lower-case', async () => {
    await expect(createUser('Alice@Example.com')).rejects.toThrow();
    expect(await prisma.user.count()).toBe(0);
  });

  it('rejects a duplicate email', async () => {
    await createUser('alice@example.com');
    await expect(createUser('alice@example.com')).rejects.toThrow();
  });
});

describe('cascading deletes', () => {
  it('deleting a document removes its versions, chunks and citations but keeps the conversation', async () => {
    const user = await createUser();
    const { document, version } = await createDocumentWithVersion(user.id);
    const chunkId = await insertChunk({
      ownerId: user.id,
      documentId: document.id,
      versionId: version.id,
      chunkIndex: 0,
      embedding: axisVector(0),
    });
    const conversation = await prisma.conversation.create({ data: { userId: user.id, title: 'Q' } });
    const message = await prisma.message.create({
      data: { conversationId: conversation.id, role: 'ASSISTANT', content: 'Answer [1]' },
    });
    await prisma.messageCitation.create({
      data: {
        messageId: message.id,
        ordinal: 1,
        documentId: document.id,
        versionId: version.id,
        chunkId,
        pageStart: 1,
        pageEnd: 1,
        excerpt: 'secret excerpt',
        score: 0.9,
      },
    });

    await prisma.document.delete({ where: { id: document.id } });

    expect(await prisma.documentVersion.count()).toBe(0);
    expect(await prisma.messageCitation.count()).toBe(0);
    expect(await countChunks()).toBe(0);
    expect(await prisma.message.count()).toBe(1);
  });

  it('deleting a user removes everything they own', async () => {
    const user = await createUser();
    const { document, version } = await createDocumentWithVersion(user.id);
    await insertChunk({
      ownerId: user.id,
      documentId: document.id,
      versionId: version.id,
      chunkIndex: 0,
      embedding: axisVector(0),
    });
    await prisma.conversation.create({ data: { userId: user.id, title: 'Q' } });

    await prisma.user.delete({ where: { id: user.id } });

    expect(await prisma.document.count()).toBe(0);
    expect(await prisma.conversation.count()).toBe(0);
    expect(await countChunks()).toBe(0);
  });
});
