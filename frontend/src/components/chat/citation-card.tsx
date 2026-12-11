"use client";

import { FileText } from "lucide-react";
import { useState } from "react";
import { formatPages } from "@/lib/format";
import type { Citation } from "@/types/api";

const COLLAPSE_AT = 220;

/** One source of an answer: the document, its pages and the quoted passage. */
export function CitationCard({ citation, anchorId }: { citation: Citation; anchorId: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = citation.excerpt.length > COLLAPSE_AT;

  return (
    <li
      id={anchorId}
      className="scroll-mt-4 rounded-lg border border-zinc-200 bg-white p-3 target:border-zinc-900 target:ring-1 target:ring-zinc-900"
    >
      <div className="flex items-start gap-2">
        <span className="flex size-5 shrink-0 items-center justify-center rounded bg-zinc-900 text-[11px] font-semibold text-white">
          {citation.label}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-medium text-zinc-900">
            <FileText className="size-3.5 shrink-0 text-zinc-400" aria-hidden />
            <span className="truncate" title={citation.documentName}>
              {citation.documentName}
            </span>
          </p>
          <p className="text-xs text-zinc-500">
            {formatPages(citation.pageStart, citation.pageEnd)}
            {citation.chunkId === null && " · from a previous version of this document"}
          </p>
        </div>
      </div>
      <blockquote
        className={`mt-2 whitespace-pre-wrap border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed text-zinc-600 ${
          long && !expanded ? "line-clamp-4" : ""
        }`}
      >
        {citation.excerpt}
      </blockquote>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="mt-1 text-xs font-medium text-zinc-700 hover:text-zinc-900"
        >
          {expanded ? "Show less" : "Show full excerpt"}
        </button>
      )}
    </li>
  );
}
