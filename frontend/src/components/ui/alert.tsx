import { CircleAlert, CircleCheck, Info } from "lucide-react";
import type { ReactNode } from "react";

type Tone = "error" | "success" | "info";

const TONES: Record<Tone, { className: string; Icon: typeof Info }> = {
  error: { className: "border-red-200 bg-red-50 text-red-800", Icon: CircleAlert },
  success: { className: "border-emerald-200 bg-emerald-50 text-emerald-800", Icon: CircleCheck },
  info: { className: "border-zinc-200 bg-zinc-50 text-zinc-700", Icon: Info },
};

export function Alert({ tone = "info", children }: { tone?: Tone; children: ReactNode }) {
  const { className, Icon } = TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${className}`}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}
