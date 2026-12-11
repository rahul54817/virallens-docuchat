import { prisma } from '../db/prisma.js';
import { Prisma } from '../generated/prisma/client.js';
import { toVectorLiteral } from '../utils/vector.js';

export interface SearchParams {
  /** The authenticated user. Only their chunks can ever be returned. */
  ownerId: string;
  /** Query embedding (unit length, EMBEDDING_DIMENSIONS long). */
  embedding: number[];
  topK: number;
  /** Optional: search only these documents (still restricted to the owner). */
  documentIds?: string[];
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  versionId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  content: string;
  /** Cosine similarity to the query, from -1 to 1 (higher is more similar). */
  score: number;
}

interface ChunkRow {
  chunk_id: string;
  document_id: string;
  document_name: string;
  version_id: string;
  chunk_index: number;
  page_start: number;
  page_end: number;
  content: string;
  score: number;
}

/**
 * Cosine-similarity search over the user's searchable chunks.
 *
 * Every privacy and freshness rule is enforced in this one SQL statement, never in application code:
 * - the chunk belongs to the user (owner_id, from the verified session);
 * - its document is READY (not processing, failed or being deleted);
 * - its version is the document's active version, and that version is READY.
 *
 * The search is exact (no approximate index), so these filters can't make it return fewer than
 * topK matches when more exist.
 */
export async function searchChunks(params: SearchParams): Promise<RetrievedChunk[]> {
  if (params.topK < 1) return [];
  if (params.documentIds?.length === 0) return [];

  const query = toVectorLiteral(params.embedding);
  const documentFilter = params.documentIds
    ? Prisma.sql`AND c.document_id IN (${Prisma.join(params.documentIds.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;

  const rows = await prisma.$queryRaw<ChunkRow[]>`
    SELECT
      c.id AS chunk_id,
      c.document_id,
      d.name AS document_name,
      c.version_id,
      c.chunk_index,
      c.page_start,
      c.page_end,
      c.content,
      (1 - (c.embedding <=> ${query}::vector))::float8 AS score
    FROM document_chunks c
    JOIN documents d
      ON d.id = c.document_id
     AND d.owner_id = c.owner_id
     AND d.active_version_id = c.version_id
    JOIN document_versions v
      ON v.id = c.version_id
    WHERE c.owner_id = ${params.ownerId}::uuid
      AND d.status = 'READY'
      AND v.status = 'READY'
      ${documentFilter}
    ORDER BY c.embedding <=> ${query}::vector, c.id
    LIMIT ${params.topK}`;

  return rows.map((row) => ({
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentName: row.document_name,
    versionId: row.version_id,
    chunkIndex: row.chunk_index,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    content: row.content,
    score: row.score,
  }));
}
