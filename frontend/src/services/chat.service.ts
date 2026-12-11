import { apiFetch } from "@/lib/api-client";
import type { Conversation, Message, Pagination } from "@/types/api";

export function listConversations(
  params: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<{ conversations: Conversation[]; pagination: Pagination }> {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  const qs = query.toString();
  return apiFetch(`/chat/conversations${qs ? `?${qs}` : ""}`, { signal });
}

export async function createConversation(): Promise<Conversation> {
  const { conversation } = await apiFetch<{ conversation: Conversation }>("/chat/conversations", {
    method: "POST",
    body: JSON.stringify({}),
  });
  return conversation;
}

/** One page of messages, oldest first; `nextBefore` loads the page before it (null at the start). */
export function listMessages(
  conversationId: string,
  params: { before?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<{ messages: Message[]; nextBefore: string | null }> {
  const query = new URLSearchParams();
  if (params.before) query.set("before", params.before);
  if (params.limit) query.set("limit", String(params.limit));
  const qs = query.toString();
  return apiFetch(`/chat/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ""}`, {
    signal,
  });
}

export function sendMessage(
  conversationId: string,
  content: string,
): Promise<{ conversation: Conversation; messages: [Message, Message] }> {
  return apiFetch(`/chat/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: "POST",
    body: JSON.stringify({ content }),
  });
}
