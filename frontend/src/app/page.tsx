import { FileText } from "lucide-react";
import { BackendStatus } from "@/components/layout/backend-status";

// Temporary landing page for the scaffolding phase. Replaced by the login/landing screen
// once authentication exists.
export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-8 shadow-sm">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-zinc-900 text-white">
            <FileText className="size-5" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">Virallens DocuChat</h1>
        </div>
        <p className="mb-6 text-sm text-zinc-600">
          Ask questions about your own documents and get answers with page-level citations.
        </p>
        <BackendStatus />
      </div>
    </main>
  );
}
