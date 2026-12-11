"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/lib/format";

export interface Resource<T> {
  data: T | undefined;
  /** Message of the last failed load (cleared by the next successful one). */
  error: string | null;
  /** True until the first load finishes. */
  loading: boolean;
  /** Loads again, keeping the current data on screen meanwhile. */
  reload: () => void;
}

interface Options<T> {
  /** While this returns true for the loaded data, it is fetched again every `pollMs`. */
  pollWhile?: (data: T) => boolean;
  pollMs?: number;
}

/**
 * Loads data from the API on mount and whenever `load` changes (wrap it in useCallback).
 * In-flight requests are aborted on change/unmount, so a stale response never overwrites a newer one.
 */
export function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  { pollWhile, pollMs = 3000 }: Options<T> = {},
): Resource<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const pollWhileRef = useRef(pollWhile);

  useEffect(() => {
    pollWhileRef.current = pollWhile;
  });

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function run() {
      try {
        const result = await load(controller.signal);
        if (controller.signal.aborted) return;
        setData(result);
        setError(null);
        if (pollWhileRef.current?.(result)) timer = setTimeout(run, pollMs);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(errorMessage(err));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void run();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, pollMs, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, loading, reload };
}
