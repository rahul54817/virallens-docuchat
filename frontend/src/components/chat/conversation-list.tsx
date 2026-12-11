import Link from "next/link";
import { formatDateTime } from "@/lib/format";
import type { Conversation } from "@/types/api";

export function ConversationList({
  conversations,
  activeId,
}: {
  conversations: Conversation[];
  activeId: string | null;
}) {
  if (conversations.length === 0) {
    return <p className="px-3 py-2 text-sm text-zinc-500">No conversations yet.</p>;
  }
  return (
    <ul className="space-y-0.5">
      {conversations.map((conversation) => {
        const active = conversation.id === activeId;
        return (
          <li key={conversation.id}>
            <Link
              href={`/chat?c=${conversation.id}`}
              aria-current={active ? "page" : undefined}
              className={`block rounded-lg px-3 py-2 ${active ? "bg-zinc-100" : "hover:bg-zinc-50"}`}
            >
              <p className="truncate text-sm font-medium text-zinc-900">{conversation.title}</p>
              <p className="text-xs text-zinc-500">{formatDateTime(conversation.updatedAt)}</p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
