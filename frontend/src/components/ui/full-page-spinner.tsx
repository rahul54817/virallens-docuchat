import { LoaderCircle } from "lucide-react";

export function FullPageSpinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6" role="status">
      <LoaderCircle className="size-6 animate-spin text-zinc-400" aria-hidden />
      <span className="sr-only">{label}</span>
    </div>
  );
}
