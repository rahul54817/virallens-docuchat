import { createHash } from 'node:crypto';
import { prisma } from '../../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { deleteFile, saveFile } from '../../services/storage.service.js';
import type {
  DocumentDetailDto,
  DocumentSummaryDto,
  DocumentVersionDto,
  Pagination,
  UploadedPdf,
} from '../../types/documents.js';
import { AppError, badRequest, notFound } from '../../utils/app-error.js';
import { logger } from '../../utils/logger.js';
import type { ListDocumentsQuery } from './documents.schemas.js';
import { hasPdfSignature, toDisplayName, unsupportedFileType } from './pdf-file.js';

// Explicit selects: storage keys and hashes are never read into a response object.
const versionSelect = {
  id: true,
  versionNumber: true,
  status: true,
  originalFilename: true,
  sizeBytes: true,
  pageCount: true,
  errorMessage: true,
  createdAt: true,
  processedAt: true,
} satisfies Prisma.DocumentVersionSelect;

const summarySelect = {
  id: true,
  name: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  activeVersion: { select: versionSelect },
  versions: { select: versionSelect, orderBy: { versionNumber: 'desc' }, take: 1 },
  _count: { select: { versions: true } },
} satisfies Prisma.DocumentSelect;

const detailSelect = {
  ...summarySelect,
  versions: { select: versionSelect, orderBy: { versionNumber: 'desc' } },
} satisfies Prisma.DocumentSelect;

type VersionRow = Prisma.DocumentVersionGetPayload<{ select: typeof versionSelect }>;
type SummaryRow = Prisma.DocumentGetPayload<{ select: typeof summarySelect }>;

/** Documents the user can see: their own, minus any being deleted. */
function visibleTo(ownerId: string): Prisma.DocumentWhereInput {
  return { ownerId, status: { not: 'DELETING' } };
}

/**
 * Stores an uploaded PDF as a new document with version 1.
 *
 * The file is written first and the rows second, so a failure can leave at most an orphaned file
 * that no row points to (never a row pointing at a missing file); a failed insert removes the file.
 * Processing (text extraction, chunking, embeddings) is started separately.
 */
export async function uploadDocument(ownerId: string, file: UploadedPdf): Promise<DocumentDetailDto> {
  if (file.contents.length === 0) throw badRequest('The file is empty');
  if (!hasPdfSignature(file.contents)) throw unsupportedFileType();

  const sha256 = createHash('sha256').update(file.contents).digest('hex');
  await assertNotDuplicate(ownerId, sha256);

  const name = toDisplayName(file.originalName);
  const storageKey = await saveFile(file.contents);
  try {
    // A nested create runs as one transaction: the document never exists without its version.
    const document = await prisma.document.create({
      data: {
        ownerId,
        name,
        status: 'PROCESSING',
        versions: {
          create: {
            versionNumber: 1,
            status: 'UPLOADED',
            originalFilename: name,
            storageKey,
            mimeType: 'application/pdf',
            sizeBytes: file.contents.length,
            sha256,
          },
        },
      },
      select: detailSelect,
    });
    return toDetailDto(document);
  } catch (err) {
    await deleteFile(storageKey).catch((cleanupErr: unknown) => {
      logger.error({ err: cleanupErr, storageKey }, 'Could not remove file after a failed upload');
    });
    throw err;
  }
}

/**
 * Stores an uploaded PDF as the next version of one of the user's documents.
 *
 * The new version is processed on its own; the document keeps answering from its current active
 * version until the new one is READY, and keeps it if the new one fails. Only one version per
 * document is processed at a time, so activations always happen in upload order.
 */
export async function uploadVersion(
  ownerId: string,
  documentId: string,
  file: UploadedPdf,
): Promise<{ document: DocumentDetailDto; versionId: string }> {
  if (file.contents.length === 0) throw badRequest('The file is empty');
  if (!hasPdfSignature(file.contents)) throw unsupportedFileType();
  // Checked again under a lock below; this only avoids writing a file for a document that isn't there.
  await getDocument(ownerId, documentId);

  const sha256 = createHash('sha256').update(file.contents).digest('hex');
  await assertNotDuplicate(ownerId, sha256);

  const filename = toDisplayName(file.originalName);
  const storageKey = await saveFile(file.contents);
  let versionId: string;
  try {
    versionId = await prisma.$transaction(async (tx) => {
      // Lock the document: concurrent uploads, activation and deletion wait for this transaction.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM documents
        WHERE id = ${documentId}::uuid AND owner_id = ${ownerId}::uuid AND status <> 'DELETING'
        FOR UPDATE`;
      if (locked.length === 0) throw notFound('Document not found');

      const inProgress = await tx.documentVersion.count({
        where: { documentId, status: { in: ['UPLOADED', 'PROCESSING'] } },
      });
      if (inProgress > 0) {
        throw new AppError(
          409,
          'VERSION_IN_PROGRESS',
          'A version of this document is still processing. Wait until it finishes, then upload again.',
        );
      }

      const latest = await tx.documentVersion.aggregate({
        where: { documentId },
        _max: { versionNumber: true },
      });
      const version = await tx.documentVersion.create({
        data: {
          documentId,
          versionNumber: (latest._max.versionNumber ?? 0) + 1,
          status: 'UPLOADED',
          originalFilename: filename,
          storageKey,
          mimeType: 'application/pdf',
          sizeBytes: file.contents.length,
          sha256,
        },
        select: { id: true },
      });
      // A document with nothing searchable (its first version failed) is processing again.
      // One with an active version stays READY and keeps answering from it.
      await tx.document.updateMany({
        where: { id: documentId, status: 'FAILED' },
        data: { status: 'PROCESSING' },
      });
      return version.id;
    });
  } catch (err) {
    await deleteFile(storageKey).catch((cleanupErr: unknown) => {
      logger.error({ err: cleanupErr, storageKey }, 'Could not remove file after a failed version upload');
    });
    throw err;
  }
  return { document: await getDocument(ownerId, documentId), versionId };
}

/**
 * Rejects a file the user already has as a live document (uploading, processing or ready).
 * Failed and superseded versions don't count, so a failed upload can simply be retried.
 */
async function assertNotDuplicate(ownerId: string, sha256: string): Promise<void> {
  const existing = await prisma.documentVersion.findFirst({
    where: {
      sha256,
      status: { in: ['UPLOADED', 'PROCESSING', 'READY'] },
      document: visibleTo(ownerId),
    },
    select: { document: { select: { id: true, name: true } } },
  });
  if (existing) {
    throw new AppError(
      409,
      'DUPLICATE_DOCUMENT',
      `You have already uploaded this file as "${existing.document.name}"`,
      { documentId: existing.document.id },
    );
  }
}

export async function listDocuments(
  ownerId: string,
  query: ListDocumentsQuery,
): Promise<{ documents: DocumentSummaryDto[]; pagination: Pagination }> {
  const where = query.status ? { ownerId, status: query.status } : visibleTo(ownerId);
  const [rows, total] = await prisma.$transaction([
    prisma.document.findMany({
      where,
      select: summarySelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.document.count({ where }),
  ]);
  return {
    documents: rows.map(toSummaryDto),
    pagination: { page: query.page, pageSize: query.pageSize, total },
  };
}

/** Another user's document is reported as not found, so ids can't be probed for existence. */
export async function getDocument(ownerId: string, documentId: string): Promise<DocumentDetailDto> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, ...visibleTo(ownerId) },
    select: detailSelect,
  });
  if (!document) throw notFound('Document not found');
  return toDetailDto(document);
}

function toVersionDto(version: VersionRow): DocumentVersionDto {
  return {
    ...version,
    createdAt: version.createdAt.toISOString(),
    processedAt: version.processedAt?.toISOString() ?? null,
  };
}

function toSummaryDto(row: SummaryRow): DocumentSummaryDto {
  const latest = row.versions[0];
  // The schema can't express "at least one version", but every write path creates one.
  if (!latest) throw new Error(`Document ${row.id} has no versions`);
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    activeVersion: row.activeVersion ? toVersionDto(row.activeVersion) : null,
    latestVersion: toVersionDto(latest),
    versionCount: row._count.versions,
  };
}

function toDetailDto(row: SummaryRow): DocumentDetailDto {
  return { ...toSummaryDto(row), versions: row.versions.map(toVersionDto) };
}
