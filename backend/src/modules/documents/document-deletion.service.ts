import { prisma } from '../../db/prisma.js';
import { deleteFile } from '../../services/storage.service.js';
import { AppError, notFound } from '../../utils/app-error.js';
import { logger } from '../../utils/logger.js';

/** Replaces the text of every answer that cited a deleted document. */
export const SOURCE_DELETED_MESSAGE = 'This answer was removed because a document it cited was deleted.';

/** A failed cleanup is retried once after this delay, and again at every startup. */
const RETRY_DELAY_MS = 60_000;

type RemoveFile = (storageKey: string) => Promise<void>;

/**
 * Deletes one of the user's documents and everything derived from it:
 *
 * 1. The document is marked DELETING. From that moment it is excluded from lists, search and new
 *    questions (every query filters on status), even if the remaining steps fail.
 * 2. The files of all its versions are removed from storage.
 * 3. In one transaction: answers that cited it are redacted (their text quoted the document) and
 *    lose all their citations; then the document row is deleted, which cascades to its versions,
 *    chunks with embeddings, and any remaining citations.
 *
 * Files go before rows: if a step fails, the DELETING row still lists the files to remove, so the
 * deletion can be finished later (retried automatically, see resumePendingDeletions). A document
 * already being deleted can be deleted again, which simply retries the cleanup.
 */
export async function deleteDocument(
  ownerId: string,
  documentId: string,
  removeFile: RemoveFile = deleteFile,
): Promise<void> {
  // Waits for any activation holding the document's row lock; activation re-checks the status.
  const { count } = await prisma.document.updateMany({
    where: { id: documentId, ownerId },
    data: { status: 'DELETING' },
  });
  if (count === 0) throw notFound('Document not found');

  try {
    await purgeDocument(documentId, removeFile);
  } catch (err) {
    logger.error({ err, documentId }, 'Document deletion did not finish; will retry');
    setTimeout(() => void retryPurge(documentId), RETRY_DELAY_MS).unref();
    throw new AppError(
      500,
      'DELETION_INCOMPLETE',
      'The document was removed from your library and from search, but cleaning up its files did not finish. It will be completed automatically.',
    );
  }
  logger.info({ documentId }, 'Document deleted');
}

async function purgeDocument(documentId: string, removeFile: RemoveFile): Promise<void> {
  const versions = await prisma.documentVersion.findMany({
    where: { documentId },
    select: { storageKey: true },
  });
  // deleteFile ignores files that are already gone, so a retry is harmless.
  for (const { storageKey } of versions) await removeFile(storageKey);

  await prisma.$transaction(async (tx) => {
    const citing = await tx.message.findMany({
      where: { citations: { some: { documentId } } },
      select: { id: true },
    });
    const messageIds = citing.map((m) => m.id);
    if (messageIds.length > 0) {
      // The whole answer goes, including citations of other documents: its text may mix sources.
      await tx.messageCitation.deleteMany({ where: { messageId: { in: messageIds } } });
      await tx.message.updateMany({
        where: { id: { in: messageIds } },
        data: { content: SOURCE_DELETED_MESSAGE },
      });
    }
    // deleteMany: a concurrent retry may already have removed the row.
    await tx.document.deleteMany({ where: { id: documentId, status: 'DELETING' } });
  });
}

async function retryPurge(documentId: string): Promise<void> {
  try {
    await purgeDocument(documentId, deleteFile);
    logger.info({ documentId }, 'Document deletion finished on retry');
  } catch (err) {
    logger.error({ err, documentId }, 'Document deletion retry failed; it will be retried at startup');
  }
}

/**
 * Finishes deletions interrupted by a failure or restart. Run at startup; documents stay hidden and
 * unsearchable (status DELETING) until then.
 */
export async function resumePendingDeletions(removeFile: RemoveFile = deleteFile): Promise<number> {
  const pending = await prisma.document.findMany({ where: { status: 'DELETING' }, select: { id: true } });
  let finished = 0;
  for (const { id } of pending) {
    try {
      await purgeDocument(id, removeFile);
      finished += 1;
    } catch (err) {
      logger.error({ err, documentId: id }, 'Could not finish a pending document deletion');
    }
  }
  return finished;
}
