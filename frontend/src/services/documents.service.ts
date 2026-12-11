import { apiFetch } from "@/lib/api-client";
import type { DocumentDetail, DocumentStatus, DocumentSummary, Pagination } from "@/types/api";

export interface DocumentList {
  documents: DocumentSummary[];
  pagination: Pagination;
}

export function listDocuments(
  params: { page?: number; pageSize?: number; status?: DocumentStatus } = {},
  signal?: AbortSignal,
): Promise<DocumentList> {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.status) query.set("status", params.status);
  const qs = query.toString();
  return apiFetch<DocumentList>(`/documents${qs ? `?${qs}` : ""}`, { signal });
}

function pdfForm(file: File): FormData {
  const body = new FormData();
  body.append("file", file);
  return body;
}

export async function uploadDocument(file: File): Promise<DocumentDetail> {
  const { document } = await apiFetch<{ document: DocumentDetail }>("/documents/upload", {
    method: "POST",
    body: pdfForm(file),
  });
  return document;
}

/** Uploads a replacement. The current version keeps answering until the new one is ready. */
export async function uploadVersion(documentId: string, file: File): Promise<DocumentDetail> {
  const { document } = await apiFetch<{ document: DocumentDetail }>(
    `/documents/${encodeURIComponent(documentId)}/versions`,
    { method: "POST", body: pdfForm(file) },
  );
  return document;
}

export async function getDocument(documentId: string, signal?: AbortSignal): Promise<DocumentDetail> {
  const { document } = await apiFetch<{ document: DocumentDetail }>(
    `/documents/${encodeURIComponent(documentId)}`,
    { signal },
  );
  return document;
}

/** Deletes the document, all its versions and everything derived from them. */
export async function deleteDocument(documentId: string): Promise<void> {
  await apiFetch<void>(`/documents/${encodeURIComponent(documentId)}`, { method: "DELETE" });
}

/** True while the newest upload of a document is still being processed. */
export function isProcessing(document: DocumentSummary): boolean {
  return document.latestVersion.status === "UPLOADED" || document.latestVersion.status === "PROCESSING";
}
