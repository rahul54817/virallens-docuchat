import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/db/prisma.js';
import { toVectorLiteral } from '../../src/utils/vector.js';
import { fakeEmbedding } from './fake-embedder.js';

/** Empties every table. Only ever runs against the *_test database (see vitest.config.ts). */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRaw`TRUNCATE TABLE users, documents, document_versions, document_chunks,
    conversations, messages, message_citations CASCADE`;
}

/** A 1536-dim unit vector pointing along axis `i`, optionally blended with axis `j`. */
export function axisVector(i: number, j?: number, weight = 0.5): number[] {
  const v = new Array<number>(1536).fill(0);
  if (j === undefined) {
    v[i] = 1;
  } else {
    v[i] = 1 - weight;
    v[j] = weight;
  }
  return v;
}

export async function createUser(email = `${randomUUID()}@example.com`) {
  return prisma.user.create({
    data: { name: 'Test User', email, passwordHash: 'not-a-real-hash' },
  });
}

export async function createDocumentWithVersion(ownerId: string, name = 'report.pdf') {
  const document = await prisma.document.create({ data: { ownerId, name } });
  const version = await prisma.documentVersion.create({
    data: {
      documentId: document.id,
      versionNumber: 1,
      originalFilename: name,
      storageKey: `${randomUUID()}.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      sha256: 'a'.repeat(64),
    },
  });
  return { document, version };
}

interface ChunkInput {
  ownerId: string;
  documentId: string;
  versionId: string;
  chunkIndex: number;
  embedding: number[];
  content?: string;
  pageStart?: number;
  pageEnd?: number;
}

export async function insertChunk(input: ChunkInput): Promise<string> {
  const id = randomUUID();
  const pageStart = input.pageStart ?? 1;
  await prisma.$executeRaw`
    INSERT INTO document_chunks
      (id, owner_id, document_id, version_id, chunk_index, page_start, page_end, content, token_count, embedding)
    VALUES
      (${id}::uuid, ${input.ownerId}::uuid, ${input.documentId}::uuid, ${input.versionId}::uuid,
       ${input.chunkIndex}, ${pageStart}, ${input.pageEnd ?? pageStart},
       ${input.content ?? `chunk ${input.chunkIndex}`}, 10, ${toVectorLiteral(input.embedding)}::vector)`;
  return id;
}

/** Total chunk rows, counted in SQL like the rest of the chunk access. */
export async function countChunks(): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM document_chunks`;
  return Number(rows[0]?.count ?? 0);
}

/**
 * A READY document whose active version holds the given chunks, embedded with the test fake
 * embedder so that retrieval by question text behaves realistically.
 */
export async function createSearchableDocument(
  ownerId: string,
  name: string,
  chunks: Array<{ content: string; page: number }>,
) {
  const { document, version } = await createDocumentWithVersion(ownerId, name);
  await prisma.documentVersion.update({ where: { id: version.id }, data: { status: 'READY' } });
  await prisma.document.update({
    where: { id: document.id },
    data: { status: 'READY', activeVersionId: version.id },
  });
  const chunkIds: string[] = [];
  for (const [chunkIndex, chunk] of chunks.entries()) {
    chunkIds.push(
      await insertChunk({
        ownerId,
        documentId: document.id,
        versionId: version.id,
        chunkIndex,
        embedding: fakeEmbedding(chunk.content),
        content: chunk.content,
        pageStart: chunk.page,
      }),
    );
  }
  return { document, version, chunkIds };
}
