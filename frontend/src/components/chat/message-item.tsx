import { FileX, SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { CitationCard } from "@/components/chat/citation-card";
import type { Message } from "@/types/api";

const citationAnchor = (messageId: string, label: number) => `cite-${messageId}-${label}`;

/** Answer text with each [n] marker turned into a link to its source card. */
function withCitationLinks(message: Message): ReactNode[] {
  const labels = new Set(message.citations.map((c) => c.label));
  return message.content.split(/(\[\d+\])/g).map((part, i) => {
    const match = /^\[(\d+)\]$/.exec(part);
    const label = match ? Number(match[1]) : NaN;
    if (!labels.has(label)) return part;
    return (
      <a
        key={i}
        href={`#${citationAnchor(message.id, label)}`}
        aria-label={`Source ${label}`}
        className="mx-0.5 inline-flex size-4 -translate-y-1 items-center justify-center rounded bg-zinc-200 align-baseline text-[10px] font-semibold text-zinc-800 no-underline hover:bg-zinc-900 hover:text-white"
      >
        {label}
      </a>
    );
  });
}

export function MessageItem({ message }: { message: Message }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-zinc-900 px-4 py-2.5 text-sm text-white">
          {message.content}
        </p>
      </div>
    );
  }

  if (message.kind === "source_deleted") {
    return (
      <p className="flex max-w-[85%] items-center gap-2 rounded-2xl rounded-bl-sm border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm italic text-zinc-500">
        <FileX className="size-4 shrink-0" aria-hidden />
        {message.content}
      </p>
    );
  }

  if (message.kind === "no_answer") {
    return (
      <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="flex items-center gap-2 font-medium">
          <SearchX className="size-4 shrink-0" aria-hidden />
          No relevant information found
        </p>
        <p className="mt-1">{message.content}</p>
        <p className="mt-1 text-xs text-amber-800">
          Try rephrasing the question, or check that the document containing the answer is uploaded and ready.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-[85%] space-y-3">
      <div className="whitespace-pre-wrap rounded-2xl rounded-bl-sm border border-zinc-200 bg-white px-4 py-3 text-sm leading-relaxed text-zinc-900">
        {withCitationLinks(message)}
      </div>
      <div>
        <p className="mb-1.5 text-xs font-medium text-zinc-500">Sources</p>
        <ol className="grid gap-2 sm:grid-cols-2">
          {message.citations.map((citation) => (
            <CitationCard
              key={citation.label}
              citation={citation}
              anchorId={citationAnchor(message.id, citation.label)}
            />
          ))}
        </ol>
      </div>
    </div>
  );
}
