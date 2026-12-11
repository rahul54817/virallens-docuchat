"use client";

import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/format";
import { uploadDocument } from "@/services/documents.service";
import type { DocumentSummary } from "@/types/api";

function looksLikePdf(file: File): boolean {
  // A quick check for a clear message; the server verifies the file's actual bytes.
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

/** Picks a PDF and uploads it. Results are reported to the parent, which shows them. */
export function UploadButton({
  onUploaded,
  onError,
  variant = "primary",
}: {
  onUploaded: (document: DocumentSummary) => void;
  onError: (message: string) => void;
  variant?: "primary" | "secondary";
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function handleFile(file: File) {
    if (!looksLikePdf(file)) {
      onError("Only PDF files can be uploaded.");
      return;
    }
    if (file.size === 0) {
      onError("This file is empty.");
      return;
    }
    setUploading(true);
    try {
      onUploaded(await uploadDocument(file));
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = ""; // allow choosing the same file again
          if (file) void handleFile(file);
        }}
      />
      <Button variant={variant} loading={uploading} onClick={() => inputRef.current?.click()}>
        {!uploading && <Upload className="size-4" aria-hidden />}
        {uploading ? "Uploading…" : "Upload PDF"}
      </Button>
    </>
  );
}
