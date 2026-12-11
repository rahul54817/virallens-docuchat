import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import type { TextChunk } from '../types/ingestion.js';
import { logger } from '../utils/logger.js';
import { chunkPages } from './chunking.service.js';
import { createIngestionQueue } from './ingestion-queue.js';
import { extractPdf, PdfExtractionError, type PdfFailureReason } from './pdf.service.js';
import { readFile } from './storage.service.js';

/**
 * Ingestion pipeline for one uploaded version:
 *   claim (UPLOADED → PROCESSING) → read file → extract pages → chunk → (embed + store: Phase 8)
 * Any failure marks the version FAILED with a user-safe reason; a document whose first version
 * fails becomes FAILED too, while a document with an active version keeps serving it.
 *
 * Kept separate from chat/RAG code: nothing here is reachable from a question.
 */

export type ProcessingOutcome =
  | { status: 'skipped' }
  | { status: 'chunked'; pageCount: number; chunks: TextChunk[] }
  | { status: 'failed'; reason: PdfFailureReason | 'INTERNAL' };

const FAILURE_MESSAGES: Record<PdfFailureReason | 'INTERNAL', string> = {
  PASSWORD_PROTECTED: 'This PDF is password-protected. Remove the password and upload it again.',
  INVALID_PDF: 'This file could not be read as a PDF. It may be damaged.',
  TOO_MANY_PAGES: `This PDF has more than ${env.MAX_PDF_PAGES} pages, which is the limit.`,
  TIMEOUT: 'Processing this PDF took too long and was stopped. Try a smaller file.',
  NO_TEXT:
    'This PDF has no extractable text. It may be a scanned document; scanned PDFs (OCR) are not supported yet.',
  INTERNAL: 'Something went wrong while processing this PDF. Please upload it again.',
};

export async function processVersion(versionId: string): Promise<ProcessingOutcome> {
  const version = await claimVersion(versionId);
  if (!version) return { status: 'skipped' };

  const signal = AbortSignal.timeout(env.PROCESSING_TIMEOUT_MS);
  try {
    const contents = await readFile(version.storageKey);
    const extracted = await extractPdf(contents, { maxPages: env.MAX_PDF_PAGES, signal });
    const chunks = chunkPages(extracted.pages, {
      chunkSizeTokens: env.CHUNK_SIZE_TOKENS,
      overlapTokens: env.CHUNK_OVERLAP_TOKENS,
    });
    if (chunks.length === 0) {
      throw new PdfExtractionError('NO_TEXT', 'No extractable text on any page');
    }

    await prisma.documentVersion.update({
      where: { id: versionId },
      data: { pageCount: extracted.pageCount },
    });
    logger.info(
      {
        versionId,
        pageCount: extracted.pageCount,
        chunkCount: chunks.length,
        emptyPages: extracted.pages.filter((p) => p.blocks.length === 0).length,
        unreadablePages: extracted.unreadablePages,
      },
      'Document version extracted and chunked',
    );
    // Phase 8: embed the chunks, store them and activate the version (status READY).
    return { status: 'chunked', pageCount: extracted.pageCount, chunks };
  } catch (err) {
    const reason = err instanceof PdfExtractionError ? err.reason : 'INTERNAL';
    if (reason === 'INTERNAL') {
      logger.error({ err, versionId }, 'Document processing failed unexpectedly');
    } else {
      logger.warn({ versionId, reason }, 'Document could not be processed');
    }
    await markFailed(version, FAILURE_MESSAGES[reason]);
    return { status: 'failed', reason };
  }
}

/**
 * Atomically moves a version from UPLOADED to PROCESSING. Returns null if it was already claimed,
 * finished, or its document is being deleted, so a version is never processed twice at once.
 */
async function claimVersion(versionId: string) {
  const { count } = await prisma.documentVersion.updateMany({
    where: { id: versionId, status: 'UPLOADED', document: { status: { not: 'DELETING' } } },
    data: { status: 'PROCESSING' },
  });
  if (count === 0) return null;
  return prisma.documentVersion.findUnique({
    where: { id: versionId },
    select: { id: true, documentId: true, storageKey: true },
  });
}

async function markFailed(
  version: { id: string; documentId: string },
  errorMessage: string,
): Promise<void> {
  await prisma.$transaction([
    prisma.documentVersion.updateMany({
      where: { id: version.id, status: 'PROCESSING' },
      data: { status: 'FAILED', errorMessage, processedAt: new Date() },
    }),
    // Only a document with nothing searchable fails; one with an active version keeps it.
    prisma.document.updateMany({
      where: { id: version.documentId, activeVersionId: null, status: 'PROCESSING' },
      data: { status: 'FAILED' },
    }),
  ]);
}

/**
 * Re-queues versions interrupted by a restart. Run once at startup, before serving requests:
 * with a single backend instance, anything still PROCESSING at that point was abandoned.
 */
export async function resumePendingIngestion(enqueue: (versionId: string) => void): Promise<number> {
  await prisma.documentVersion.updateMany({
    where: { status: 'PROCESSING' },
    data: { status: 'UPLOADED' },
  });
  const pending = await prisma.documentVersion.findMany({
    where: { status: 'UPLOADED', document: { status: { not: 'DELETING' } } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  pending.forEach((version) => enqueue(version.id));
  return pending.length;
}

/** The process-wide queue that runs processVersion in the background. */
export const ingestionQueue = createIngestionQueue({
  concurrency: env.PROCESSING_CONCURRENCY,
  process: processVersion,
});
