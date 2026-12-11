"use client";

import { ArrowRight, FileText, MessageSquarePlus, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { DocumentStatus } from "@/components/documents/document-status";
import { UploadButton } from "@/components/documents/upload-button";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { FullPageSpinner } from "@/components/ui/full-page-spinner";
import { Card, CardHeader, Page } from "@/components/ui/page";
import { useAuth } from "@/hooks/use-auth";
import { useResource } from "@/hooks/use-resource";
import { formatDate, formatDateTime } from "@/lib/format";
import { listConversations } from "@/services/chat.service";
import { isProcessing, listDocuments } from "@/services/documents.service";

const RECENT = 5;

async function loadOverview(signal: AbortSignal) {
  const [recent, ready, conversations] = await Promise.all([
    listDocuments({ pageSize: RECENT }, signal),
    // Only the total is needed: the count of searchable documents.
    listDocuments({ status: "READY", pageSize: 1 }, signal),
    listConversations({ pageSize: RECENT }, signal),
  ]);
  return { recent, readyCount: ready.pagination.total, conversations };
}
type Overview = Awaited<ReturnType<typeof loadOverview>>;

const linkClass = "inline-flex items-center gap-1 text-sm font-medium text-zinc-700 hover:text-zinc-900";

export default function DashboardPage() {
  const { user } = useAuth();
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const load = useCallback((signal: AbortSignal) => loadOverview(signal), []);
  const { data, error, loading, reload } = useResource(load, {
    pollWhile: (o: Overview) => o.recent.documents.some(isProcessing),
  });

  return (
    <Page
      title={`Welcome, ${user?.name ?? ""}`}
      description="Upload PDFs and ask questions. Every answer cites the pages it came from."
      actions={
        <>
          <Link
            href="/chat"
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-50"
          >
            <MessageSquarePlus className="size-4" aria-hidden />
            Ask a question
          </Link>
          <UploadButton
            onUploaded={(document) => {
              setNotice({ tone: "success", text: `“${document.name}” uploaded and is being processed.` });
              reload();
            }}
            onError={(text) => setNotice({ tone: "error", text })}
          />
        </>
      }
    >
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}

      {loading && !data ? (
        <FullPageSpinner label="Loading your overview…" />
      ) : (
        data && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Stat label="Total documents" value={data.recent.pagination.total} />
              <Stat label="Ready to search" value={data.readyCount} />
              <Stat label="Conversations" value={data.conversations.pagination.total} />
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader
                  title="Recent documents"
                  action={
                    <Link href="/documents" className={linkClass}>
                      View all <ArrowRight className="size-4" aria-hidden />
                    </Link>
                  }
                />
                {data.recent.documents.length === 0 ? (
                  <EmptyState Icon={FileText} title="No documents yet" description="Upload a PDF to get started." />
                ) : (
                  <ul className="divide-y divide-zinc-100">
                    {data.recent.documents.map((document) => (
                      <li key={document.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-zinc-900" title={document.name}>
                            {document.name}
                          </p>
                          <p className="text-xs text-zinc-500">Uploaded {formatDate(document.createdAt)}</p>
                        </div>
                        <DocumentStatus document={document} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card>
                <CardHeader
                  title="Recent conversations"
                  action={
                    <Link href="/chat" className={linkClass}>
                      Open chat <ArrowRight className="size-4" aria-hidden />
                    </Link>
                  }
                />
                {data.conversations.conversations.length === 0 ? (
                  <EmptyState
                    Icon={MessagesSquare}
                    title="No conversations yet"
                    description="Ask a question about your documents to start one."
                  />
                ) : (
                  <ul className="divide-y divide-zinc-100">
                    {data.conversations.conversations.map((conversation) => (
                      <li key={conversation.id}>
                        <Link
                          href={`/chat?c=${conversation.id}`}
                          className="block px-4 py-3 hover:bg-zinc-50"
                        >
                          <p className="truncate text-sm font-medium text-zinc-900">{conversation.title}</p>
                          <p className="text-xs text-zinc-500">
                            {conversation.messageCount} messages · {formatDateTime(conversation.updatedAt)}
                          </p>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </>
        )
      )}
    </Page>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Card className="px-4 py-4">
      <p className="text-sm text-zinc-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900">{value}</p>
    </Card>
  );
}
