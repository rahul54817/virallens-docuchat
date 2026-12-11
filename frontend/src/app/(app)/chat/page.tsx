"use client";

import { MessageSquarePlus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ConversationList } from "@/components/chat/conversation-list";
import { ConversationView } from "@/components/chat/conversation-view";
import { Alert } from "@/components/ui/alert";
import { FullPageSpinner } from "@/components/ui/full-page-spinner";
import { useResource } from "@/hooks/use-resource";
import { listConversations } from "@/services/chat.service";
import { listDocuments } from "@/services/documents.service";
import type { Message } from "@/types/api";

const CONVERSATIONS_SHOWN = 50;

export default function ChatPage() {
  // The selected conversation lives in the URL (?c=<id>), read with useSearchParams.
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <ChatWorkspace />
    </Suspense>
  );
}

const loadConversations = (signal: AbortSignal) => listConversations({ pageSize: CONVERSATIONS_SHOWN }, signal);
const loadReadyCount = async (signal: AbortSignal) =>
  (await listDocuments({ status: "READY", pageSize: 1 }, signal)).pagination.total;

function ChatWorkspace() {
  const router = useRouter();
  const activeId = useSearchParams().get("c");
  const conversations = useResource(loadConversations);
  const readyCount = useResource(loadReadyCount);
  // Messages of a conversation created on this page, handed to its view so they aren't refetched.
  const [created, setCreated] = useState<{ id: string; messages: Message[] } | null>(null);
  // Once the user leaves that conversation, forget them: on return it is loaded in full.
  const [previousId, setPreviousId] = useState(activeId);
  if (activeId !== previousId) {
    setPreviousId(activeId);
    if (created && previousId === created.id) setCreated(null);
  }

  const newChatLink = (
    <Link
      href="/chat"
      className="flex items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-50"
    >
      <MessageSquarePlus className="size-4" aria-hidden />
      New chat
    </Link>
  );

  const list = conversations.error ? (
    <div className="px-1">
      <Alert tone="error">{conversations.error}</Alert>
    </div>
  ) : conversations.data ? (
    <>
      <ConversationList conversations={conversations.data.conversations} activeId={activeId} />
      {conversations.data.pagination.total > CONVERSATIONS_SHOWN && (
        <p className="px-3 py-2 text-xs text-zinc-500">Showing the {CONVERSATIONS_SHOWN} most recent.</p>
      )}
    </>
  ) : (
    <FullPageSpinner label="Loading conversations…" />
  );

  const activeTitle = conversations.data?.conversations.find((c) => c.id === activeId)?.title;

  return (
    <div className="flex h-full min-h-0">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-200 bg-white lg:flex">
        <div className="p-3">{newChatLink}</div>
        <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {list}
        </nav>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-2.5">
          <h1 className="truncate text-sm font-semibold text-zinc-900">{activeTitle ?? (activeId ? "Conversation" : "New chat")}</h1>
          {/* Narrow screens: conversation picker instead of the sidebar. */}
          <details className="relative lg:hidden">
            <summary className="cursor-pointer list-none rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-zinc-50">
              Conversations
            </summary>
            <div className="absolute right-0 z-10 mt-2 max-h-96 w-72 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-2 shadow-lg">
              <div className="mb-2">{newChatLink}</div>
              {list}
            </div>
          </details>
        </header>

        <ConversationView
          key={activeId ?? "new"}
          conversationId={activeId}
          initialMessages={created && created.id === activeId ? created.messages : undefined}
          // Unknown while loading: allow typing; the server answers honestly either way.
          canAsk={readyCount.data === undefined || readyCount.data > 0}
          onCreated={(id, messages) => {
            setCreated({ id, messages });
            router.replace(`/chat?c=${id}`);
          }}
          onActivity={conversations.reload}
        />
      </section>
    </div>
  );
}
