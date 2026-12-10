"use client";

import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api-client";
import type { HealthStatus } from "@/types/api";

type State =
  | { kind: "loading" }
  | { kind: "ok"; health: HealthStatus }
  | { kind: "error"; message: string };

/** Calls GET /api/health through the Next.js proxy and shows the real result. */
export function BackendStatus() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    apiFetch<HealthStatus>("/health")
      .then((health) => {
        if (!cancelled) setState({ kind: "ok", health });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof ApiError ? err.message : "Backend unreachable";
        setState({ kind: "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.kind === "loading") {
    return (
      <p className="flex items-center gap-2 text-sm text-zinc-500">
        <LoaderCircle className="size-4 animate-spin" aria-hidden /> Checking backend…
      </p>
    );
  }

  if (state.kind === "error") {
    return (
      <p className="flex items-center gap-2 text-sm text-red-600" role="alert">
        <CircleAlert className="size-4" aria-hidden /> {state.message}
      </p>
    );
  }

  return (
    <p className="flex items-center gap-2 text-sm text-emerald-700">
      <CircleCheck className="size-4" aria-hidden /> Backend connected (up{" "}
      {state.health.uptimeSeconds}s)
    </p>
  );
}
