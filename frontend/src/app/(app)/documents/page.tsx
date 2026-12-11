"use client";

import { ChevronLeft, ChevronRight, FileText } from "lucide-react";
import { useCallback, useState } from "react";
import { DocumentsTable, type Notice } from "@/components/documents/documents-table";
import { UploadButton } from "@/components/documents/upload-button";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { FullPageSpinner } from "@/components/ui/full-page-spinner";
import { Card, Page } from "@/components/ui/page";
import { useResource } from "@/hooks/use-resource";
import { isProcessing, listDocuments, type DocumentList } from "@/services/documents.service";

const PAGE_SIZE = 20;
const anyProcessing = (list: DocumentList) => list.documents.some(isProcessing);

export default function DocumentsPage() {
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<Notice | null>(null);
  const load = useCallback(
    (signal: AbortSignal) => listDocuments({ page, pageSize: PAGE_SIZE }, signal),
    [page],
  );
  const { data, error, loading, reload } = useResource(load, { pollWhile: anyProcessing });

  const upload = (
    <UploadButton
      onUploaded={(document) => {
        setNotice({ tone: "success", text: `“${document.name}” uploaded. It will be searchable once processing finishes.` });
        if (page === 1) reload();
        else setPage(1);
      }}
      onError={(text) => setNotice({ tone: "error", text })}
    />
  );

  const total = data?.pagination.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Page
      title="Documents"
      description="PDFs you upload are private to your account. Answers come only from documents marked Ready."
      actions={upload}
    >
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {error && (
        <Alert tone="error">
          {error}{" "}
          <button type="button" onClick={reload} className="font-medium underline underline-offset-2">
            Try again
          </button>
        </Alert>
      )}

      <Card>
        {loading && !data ? (
          <FullPageSpinner label="Loading documents…" />
        ) : data && data.documents.length > 0 ? (
          <>
            <DocumentsTable documents={data.documents} onNotice={setNotice} onChanged={reload} />
            {lastPage > 1 && (
              <div className="flex items-center justify-between border-t border-zinc-200 px-4 py-3 text-sm text-zinc-600">
                <span>
                  Page {page} of {lastPage} · {total} documents
                </span>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    <ChevronLeft className="size-4" aria-hidden />
                    Previous
                  </Button>
                  <Button variant="secondary" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>
                    Next
                    <ChevronRight className="size-4" aria-hidden />
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : (
          data && (
            <EmptyState
              Icon={FileText}
              title="No documents yet"
              description="Upload a PDF to start asking questions about it. Text, tables and page numbers are extracted automatically."
              action={upload}
            />
          )
        )}
      </Card>
    </Page>
  );
}
