"use client";

import { LoaderCircle, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatComposer } from "@/components/chat/chat-composer";
import { MessageItem } from "@/components/chat/message-item";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { FullPageSpinner } from "@/components/ui/full-page-spinner";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/format";
import { createConversation, listMessages, sendMessage } from "@/services/chat.service";
import type { Message } from "@/types/api";

const PAGE_SIZE = 50;

/**
 * Messages of one conversation plus the question box. With `conversationId` null this is a new
 * chat: the conversation is created when the first question is sent. Render it with
 * `key={conversationId}` so switching conversations starts from a clean state.
 */
export function ConversationView({
  conversationId,
  initialMessages,
  canAsk,
  onCreated,
  onActivity,
}: {
  conversationId: string | null;
  /** Messages already known (a conversation just created here), so they aren't fetched again. */
  initialMessages?: Message[];
  /** False when the user has no documents ready to search. */
  canAsk: boolean;
  onCreated: (conversationId: string, messages: Message[]) => void;
  /** Called after a question is answered (the conversation list should refresh). */
  onActivity: () => void;
}) {
  // Only used for the first render; later changes of the prop are ignored.
  const [seed] = useState(initialMessages);
  const load = useCallback(
    async (signal: AbortSignal) =>
      conversationId && !seed
        ? listMessages(conversationId, { limit: PAGE_SIZE }, signal)
        : { messages: seed ?? [], nextBefore: null },
    [conversationId, seed],
  );
  const history = useResource(load);

  const [older, setOlder] = useState<Message[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [added, setAdded] = useState<Message[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  // A conversation created for a question that then failed is reused for the retry.
  const createdIdRef = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const messages = [...older, ...(history.data?.messages ?? []), ...added];
  const nextBefore = olderCursor === undefined ? (history.data?.nextBefore ?? null) : olderCursor;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending]);

  async function loadOlder() {
    if (!conversationId || !nextBefore) return;
    setLoadingOlder(true);
    try {
      const page = await listMessages(conversationId, { before: nextBefore, limit: PAGE_SIZE });
      setOlder((current) => [...page.messages, ...current]);
      setOlderCursor(page.nextBefore);
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function ask(question: string): Promise<boolean> {
    setPending(question);
    setSendError(null);
    try {
      let id = conversationId ?? createdIdRef.current;
      if (!id) {
        id = (await createConversation()).id;
        createdIdRef.current = id;
      }
      const result = await sendMessage(id, question);
      if (conversationId) setAdded((current) => [...current, ...result.messages]);
      else onCreated(id, result.messages);
      onActivity();
      return true;
    } catch (err) {
      setSendError(errorMessage(err));
      return false;
    } finally {
      setPending(null);
    }
  }

  if (history.loading && !history.data) return <FullPageSpinner label="Loading conversation…" />;

  if (history.error && !history.data) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="max-w-sm space-y-3 text-center">
          <Alert tone="error">{history.error}</Alert>
          <Link href="/chat" className="text-sm font-medium text-zinc-700 underline underline-offset-2">
            Start a new chat
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
          {nextBefore && (
            <div className="flex justify-center">
              <Button variant="secondary" loading={loadingOlder} onClick={() => void loadOlder()}>
                Load earlier messages
              </Button>
            </div>
          )}

          {messages.length === 0 && !pending && (
            <EmptyState
              Icon={MessagesSquare}
              title="Ask about your documents"
              description="Answers come only from the PDFs you uploaded, with the pages they came from. If your documents don't contain the answer, DocuChat says so."
            />
          )}

          {messages.map((message) => (
            <MessageItem key={message.id} message={message} />
          ))}

          {pending && (
            <>
              <div className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-zinc-900/80 px-4 py-2.5 text-sm text-white">
                  {pending}
                </p>
              </div>
              <p role="status" className="flex items-center gap-2 text-sm text-zinc-500">
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
                Searching your documents…
              </p>
            </>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="border-t border-zinc-200 bg-white">
        <div className="mx-auto w-full max-w-3xl space-y-2 px-4 py-3">
          {sendError && <Alert tone="error">{sendError}</Alert>}
          {!canAsk && (
            <Alert tone="info">
              You have no documents ready to search yet.{" "}
              <Link href="/documents" className="font-medium underline underline-offset-2">
                Upload a PDF
              </Link>{" "}
              and wait until it shows Ready.
            </Alert>
          )}
          <ChatComposer onAsk={ask} disabled={!canAsk || pending !== null} />
        </div>
      </div>
    </div>
  );
}
