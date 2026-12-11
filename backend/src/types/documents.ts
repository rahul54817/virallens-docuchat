import type { DocumentStatus, VersionStatus } from '../generated/prisma/enums.js';

/** One uploaded file of a document, as sent to clients (no storage key, path or hash). */
export interface DocumentVersionDto {
  id: string;
  versionNumber: number;
  status: VersionStatus;
  originalFilename: string;
  sizeBytes: number;
  pageCount: number | null;
  /** User-safe reason when status is FAILED. */
  errorMessage: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface DocumentSummaryDto {
  id: string;
  name: string;
  status: DocumentStatus;
  createdAt: string;
  updatedAt: string;
  /** The version answers come from. Null until a version has finished processing. */
  activeVersion: DocumentVersionDto | null;
  /** The most recent upload, which may still be processing or may have failed. */
  latestVersion: DocumentVersionDto;
  versionCount: number;
}

export interface DocumentDetailDto extends DocumentSummaryDto {
  /** Every version, newest first. */
  versions: DocumentVersionDto[];
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
}

/** A PDF received from the client; multer has already checked its size and claimed MIME type. */
export interface UploadedPdf {
  originalName: string;
  contents: Buffer;
}
