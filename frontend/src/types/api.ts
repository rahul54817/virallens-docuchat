/** Mirrors the backend's response envelope (backend/src/types/api.ts). */
export interface ApiSuccess<T> {
  data: T;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

/** A Zod issue as returned by the backend in `error.details` for VALIDATION_ERROR. */
export interface ValidationIssue {
  path: string;
  message: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
}

// ---------- Documents (mirrors backend/src/types/documents.ts) ----------

export type DocumentStatus = "PROCESSING" | "READY" | "FAILED";
export type VersionStatus = "UPLOADED" | "PROCESSING" | "READY" | "FAILED" | "SUPERSEDED";

export interface DocumentVersion {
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

export interface DocumentSummary {
  id: string;
  name: string;
  status: DocumentStatus;
  createdAt: string;
  updatedAt: string;
  /** The version answers come from; null until one has finished processing. */
  activeVersion: DocumentVersion | null;
  /** The most recent upload, which may still be processing or may have failed. */
  latestVersion: DocumentVersion;
  versionCount: number;
}

export interface DocumentDetail extends DocumentSummary {
  /** Every version, newest first. */
  versions: DocumentVersion[];
}

// ---------- Chat (mirrors backend/src/types/chat.ts) ----------

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface Citation {
  /** The [n] number used in the answer text. */
  label: number;
  documentId: string;
  documentName: string;
  versionId: string;
  chunkId: string | null;
  pageStart: number;
  pageEnd: number;
  excerpt: string;
  score: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  /**
   * question: the user's message. answer: grounded in the citations. no_answer: the documents
   * didn't contain the answer. source_deleted: removed because a cited document was deleted.
   */
  kind: "question" | "answer" | "no_answer" | "source_deleted";
  content: string;
  createdAt: string;
  /** Empty for questions and for "not in your documents" replies. */
  citations: Citation[];
}
