import { FileText } from "lucide-react";

export function Logo({ size = "md" }: { size?: "sm" | "md" }) {
  const box = size === "sm" ? "size-8" : "size-10";
  const icon = size === "sm" ? "size-4" : "size-5";
  return (
    <span className="flex items-center gap-2.5">
      <span className={`flex ${box} items-center justify-center rounded-lg bg-zinc-900 text-white`}>
        <FileText className={icon} aria-hidden />
      </span>
      <span className="font-semibold tracking-tight text-zinc-900">Virallens DocuChat</span>
    </span>
  );
}
