import { CircleAlert } from "lucide-react";
import { DocumentStatus } from "@/components/documents/document-status";
import { formatBytes, formatDate } from "@/lib/format";
import { isProcessing } from "@/services/documents.service";
import type { DocumentSummary } from "@/types/api";

/** What to say under a document's name about its newest upload, if anything. */
function latestUploadNote(document: DocumentSummary): { text: string; error: boolean } | null {
  const { activeVersion, latestVersion } = document;
  if (latestVersion.status === "FAILED") {
    const reason = latestVersion.errorMessage ?? "Processing failed.";
    return activeVersion
      ? { text: `Version ${latestVersion.versionNumber} failed: ${reason} Answers still use version ${activeVersion.versionNumber}.`, error: true }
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

export function DocumentsTable({ documents }: { documents: DocumentSummary[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="border-b border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-500">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Name</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Active version</th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">Pages</th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">Size</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Uploaded</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {documents.map((document) => {
            const shown = document.activeVersion ?? document.latestVersion;
            const note = latestUploadNote(document);
            return (
              <tr key={document.id} className="align-top">
                <td className="max-w-xs px-4 py-3">
                  <p className="truncate font-medium text-zinc-900" title={document.name}>
                    {document.name}
                  </p>
                  {note && (
                    <p className={`mt-1 flex items-start gap-1 text-xs ${note.error ? "text-red-600" : "text-zinc-500"}`}>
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
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
