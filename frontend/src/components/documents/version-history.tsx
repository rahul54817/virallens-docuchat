"use client";

import { useCallback } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { FullPageSpinner } from "@/components/ui/full-page-spinner";
import { useResource } from "@/hooks/use-resource";
import { formatBytes, formatDateTime } from "@/lib/format";
import { getDocument } from "@/services/documents.service";
import type { DocumentVersion, VersionStatus } from "@/types/api";

const STATUS: Record<VersionStatus, { label: string; tone: BadgeTone }> = {
  UPLOADED: { label: "Queued", tone: "info" },
  PROCESSING: { label: "Processing", tone: "info" },
  READY: { label: "Active", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
  SUPERSEDED: { label: "Replaced", tone: "neutral" },
};

/** Every version of a document, newest first. `refreshKey` reloads it when the document changes. */
export function VersionHistory({ documentId, refreshKey }: { documentId: string; refreshKey: string }) {
  const load = useCallback(
    (signal: AbortSignal) => getDocument(documentId, signal),
    // refreshKey is a dependency on purpose: a new version or status change reloads the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documentId, refreshKey],
  );
  const { data, error, loading } = useResource(load);

  if (loading && !data) return <FullPageSpinner label="Loading versions…" />;
  if (error && !data) return <Alert tone="error">{error}</Alert>;
  if (!data) return null;

  return (
    <ol className="space-y-2">
      {data.versions.map((version) => (
        <VersionRow key={version.id} version={version} />
      ))}
      <li className="text-xs text-zinc-500">
        Only the active version is used for answers. Replaced versions are kept as history without
        their search data, until the document is deleted.
      </li>
    </ol>
  );
}

function VersionRow({ version }: { version: DocumentVersion }) {
  const status = STATUS[version.status];
  return (
    <li className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium text-zinc-900">Version {version.versionNumber}</span>
        <Badge tone={status.tone}>{status.label}</Badge>
        <span className="min-w-0 truncate text-zinc-600" title={version.originalFilename}>
          {version.originalFilename}
        </span>
      </div>
      <p className="mt-1 text-xs text-zinc-500">
        Uploaded {formatDateTime(version.createdAt)} · {formatBytes(version.sizeBytes)}
        {version.pageCount !== null && ` · ${version.pageCount} pages`}
      </p>
      {version.errorMessage && <p className="mt-1 text-xs text-red-600">{version.errorMessage}</p>}
    </li>
  );
}
