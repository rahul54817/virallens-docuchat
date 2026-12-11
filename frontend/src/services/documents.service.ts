import { apiFetch } from "@/lib/api-client";
import type { DocumentStatus, DocumentSummary, Pagination } from "@/types/api";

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

export async function uploadDocument(file: File): Promise<DocumentSummary> {
  const body = new FormData();
  body.append("file", file);
  const { document } = await apiFetch<{ document: DocumentSummary }>("/documents/upload", {
    method: "POST",
    body,
  });
  return document;
}

/** True while the newest upload of a document is still being processed. */
export function isProcessing(document: DocumentSummary): boolean {
  return document.latestVersion.status === "UPLOADED" || document.latestVersion.status === "PROCESSING";
}
