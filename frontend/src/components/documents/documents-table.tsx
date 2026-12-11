"use client";

import { ChevronDown, ChevronRight, CircleAlert, Trash2 } from "lucide-react";
import { Fragment, useState } from "react";
import { DocumentStatus } from "@/components/documents/document-status";
import { UploadButton } from "@/components/documents/upload-button";
import { VersionHistory } from "@/components/documents/version-history";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { errorMessage, formatBytes, formatDate } from "@/lib/format";
import { deleteDocument, isProcessing, uploadVersion } from "@/services/documents.service";
import type { DocumentSummary } from "@/types/api";

export interface Notice {
  tone: "success" | "error";
  text: string;
}

/** What to say under a document's name about its newest upload, if anything. */
function latestUploadNote(document: DocumentSummary): { text: string; error: boolean } | null {
  const { activeVersion, latestVersion } = document;
  if (latestVersion.status === "FAILED") {
    const reason = latestVersion.errorMessage ?? "Processing failed.";
    return activeVersion
      ? {
          text: `Version ${latestVersion.versionNumber} failed: ${reason} Answers still use version ${activeVersion.versionNumber}.`,
          error: true,
        }
      : { text: reason, error: true };
  }
  if (activeVersion && isProcessing(document)) {
    return {
      text: `Version ${latestVersion.versionNumber} is processing. Answers use version ${activeVersion.versionNumber} until it is ready.`,
      error: false,
    };
  }
  return null;
}

export function DocumentsTable({
  documents,
  onNotice,
  onChanged,
}: {
  documents: DocumentSummary[];
  onNotice: (notice: Notice) => void;
  /** The list should be reloaded (a version was uploaded or a document deleted). */
  onChanged: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DocumentSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteDocument(toDelete.id);
      onNotice({ tone: "success", text: `“${toDelete.name}” was deleted.` });
      setToDelete(null);
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleting(false);
      // Even a failed deletion may have hidden the document already.
      onChanged();
    }
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-500">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">Name</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Active version</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Pages</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Size</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Uploaded</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {documents.map((document) => {
              const shown = document.activeVersion ?? document.latestVersion;
              const note = latestUploadNote(document);
              const expanded = expandedId === document.id;
              const processing = isProcessing(document);
              return (
                <Fragment key={document.id}>
                  <tr className="align-top">
                    <td className="max-w-xs px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setExpandedId(expanded ? null : document.id)}
                        aria-expanded={expanded}
                        className="flex max-w-full items-center gap-1 text-left font-medium text-zinc-900 hover:underline"
                        title="Show versions"
                      >
                        {expanded ? (
                          <ChevronDown className="size-4 shrink-0 text-zinc-400" aria-hidden />
                        ) : (
                          <ChevronRight className="size-4 shrink-0 text-zinc-400" aria-hidden />
                        )}
                        <span className="truncate">{document.name}</span>
                      </button>
                      {note && (
                        <p
                          className={`mt-1 flex items-start gap-1 pl-5 text-xs ${note.error ? "text-red-600" : "text-zinc-500"}`}
                        >
                          {note.error && <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />}
                          {note.text}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <DocumentStatus document={document} />
                    </td>
                    <td className="px-4 py-3 text-zinc-700">
                      {document.activeVersion ? (
                        <>
                          v{document.activeVersion.versionNumber}
                          <span className="text-zinc-400"> of {document.versionCount}</span>
                        </>
                      ) : (
                        <span className="text-zinc-400">None yet</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-zinc-700">
                      {shown.pageCount ?? <span className="text-zinc-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-zinc-700">{formatBytes(shown.sizeBytes)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-zinc-700">{formatDate(document.createdAt)}</td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1">
                        <UploadButton
                          variant="ghost"
                          label="New version"
                          upload={(file) => uploadVersion(document.id, file)}
                          disabled={processing}
                          title={processing ? "Wait until the current upload finishes processing" : "Upload a replacement PDF"}
                          onUploaded={() => {
                            onNotice({
                              tone: "success",
                              text: `New version of “${document.name}” uploaded. Answers keep using the current version until it is ready.`,
                            });
                            onChanged();
                          }}
                          onError={(text) => onNotice({ tone: "error", text })}
                        />
                        <Button
                          variant="danger-ghost"
                          aria-label={`Delete ${document.name}`}
                          title="Delete document"
                          onClick={() => {
                            setDeleteError(null);
                            setToDelete(document);
                          }}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </div>
                    </td>
                  </tr>
                  {expanded && (
                    <tr>
                      <td colSpan={7} className="bg-zinc-50 px-4 py-3">
                        <VersionHistory
                          documentId={document.id}
                          refreshKey={`${document.latestVersion.id}:${document.latestVersion.status}`}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {toDelete && (
        <ConfirmDialog
          title={`Delete “${toDelete.name}”?`}
          confirmLabel="Delete document"
          busy={deleting}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setToDelete(null)}
        >
          <p>
            This permanently deletes the document, all {toDelete.versionCount}{" "}
            {toDelete.versionCount === 1 ? "version" : "versions"} and its search data. It stops being
            used for answers immediately.
          </p>
          <p>Earlier answers that cited it will be removed from your conversations.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
