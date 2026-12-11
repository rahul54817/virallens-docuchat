import { LoaderCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { isProcessing } from "@/services/documents.service";
import type { DocumentSummary } from "@/types/api";

/** Whether a document can be searched, and what is happening to its newest upload. */
export function DocumentStatus({ document }: { document: DocumentSummary }) {
  if (isProcessing(document)) {
    return (
      <Badge tone="info">
        <LoaderCircle className="size-3 animate-spin" aria-hidden />
        {document.activeVersion ? "Updating" : "Processing"}
      </Badge>
    );
  }
  if (document.status === "READY") return <Badge tone="success">Ready</Badge>;
  return <Badge tone="danger">Failed</Badge>;
}
