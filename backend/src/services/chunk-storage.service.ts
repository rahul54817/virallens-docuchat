import { randomUUID } from 'node:crypto';
import { prisma } from '../db/prisma.js';
import { Prisma } from '../generated/prisma/client.js';
import type { TextChunk } from '../types/ingestion.js';
import { toVectorLiteral } from '../utils/vector.js';

/** Rows per INSERT statement: each row carries a ~20 KB vector literal. */
const INSERT_BATCH_SIZE = 100;

export interface VersionRef {
  id: string;
  documentId: string;
  ownerId: string;
}

/** The version can no longer be activated (deleted, or no longer PROCESSING). */
export class ActivationAbortedError extends Error {
  constructor() {
    super('Version is no longer processing; its chunks were not stored');
    this.name = 'ActivationAbortedError';
  }
}

/**
 * Stores a version's chunks with their embeddings and makes it the document's active version, in one
 * transaction: searches see either the old active version or the complete new one, never a mix.
 *
 * - Chunks are written with parameterized SQL (vector columns are outside Prisma's query API).
 *   Any chunks left by an earlier attempt are removed first, so a retry can't duplicate them.
 * - The previously active version, if any, becomes SUPERSEDED and its chunks are deleted.
 * - Nothing is committed unless the version is still PROCESSING and its document isn't being
 *   deleted; both are checked inside the transaction, after locking the document row.
 */
export async function storeChunksAndActivate(
  version: VersionRef,
  chunks: TextChunk[],
  embeddings: number[][],
): Promise<void> {
  if (chunks.length !== embeddings.length) {
    throw new Error(`Got ${embeddings.length} embeddings for ${chunks.length} chunks`);
  }
  if (chunks.length === 0) throw new Error('A version needs at least one chunk to be activated');

  await prisma.$transaction(
    async (tx) => {
      // Lock the document so a concurrent delete or activation waits for this one.
      const locked = await tx.$queryRaw<{ status: string; active_version_id: string | null }[]>`
        SELECT status, active_version_id FROM documents
        WHERE id = ${version.documentId}::uuid AND owner_id = ${version.ownerId}::uuid
        FOR UPDATE`;
      const document = locked[0];
      if (!document || document.status === 'DELETING') throw new ActivationAbortedError();

      const claimed = await tx.documentVersion.updateMany({
        where: { id: version.id, documentId: version.documentId, status: 'PROCESSING' },
        data: { status: 'READY', processedAt: new Date(), errorMessage: null },
      });
      if (claimed.count === 0) throw new ActivationAbortedError();

      await tx.$executeRaw`DELETE FROM document_chunks WHERE version_id = ${version.id}::uuid`;
      for (let start = 0; start < chunks.length; start += INSERT_BATCH_SIZE) {
        const rows = chunks.slice(start, start + INSERT_BATCH_SIZE).map((chunk, offset) => {
          const embedding = embeddings[start + offset];
          if (!embedding) throw new Error(`Missing embedding for chunk ${chunk.chunkIndex}`);
          // Prisma's uuid() default is generated client-side, so raw inserts supply the id.
          return Prisma.sql`(
            ${randomUUID()}::uuid, ${version.ownerId}::uuid, ${version.documentId}::uuid, ${version.id}::uuid,
            ${chunk.chunkIndex}, ${chunk.pageStart}, ${chunk.pageEnd}, ${chunk.content},
            ${chunk.tokenCount}, ${toVectorLiteral(embedding)}::vector, ${JSON.stringify(chunk.metadata)}::jsonb
          )`;
        });
        await tx.$executeRaw`
          INSERT INTO document_chunks
            (id, owner_id, document_id, version_id, chunk_index, page_start, page_end, content,
             token_count, embedding, metadata)
          VALUES ${Prisma.join(rows)}`;
      }

      const previousActiveId = document.active_version_id;
      if (previousActiveId && previousActiveId !== version.id) {
        await tx.documentVersion.update({
          where: { id: previousActiveId },
          data: { status: 'SUPERSEDED' },
        });
        // A superseded version is never searched again, so its chunks and embeddings go. Its row and
        // file stay as version history until the document is deleted; citations of it keep their
        // excerpt (their chunk_id becomes NULL).
        await tx.$executeRaw`DELETE FROM document_chunks WHERE version_id = ${previousActiveId}::uuid`;
      }
      await tx.document.update({
        where: { id: version.documentId },
        data: { activeVersionId: version.id, status: 'READY' },
      });
    },
    // Thousands of vector rows take longer than Prisma's 5 s default.
    { timeout: 120_000, maxWait: 10_000 },
  );
}
