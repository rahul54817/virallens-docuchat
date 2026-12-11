import { logger } from '../utils/logger.js';

/**
 * A minimal in-process job queue: runs at most `concurrency` jobs at once and ignores an id that
 * is already queued or running. Jobs live in memory only; on restart, pending versions are found
 * again in the database (see resumePendingIngestion). Enough for a single-instance MVP; several
 * backend instances would need a shared queue.
 */
export interface IngestionQueue {
  enqueue(versionId: string): void;
  /** Resolves once nothing is queued or running (used by tests and shutdown). */
  onIdle(): Promise<void>;
}

export function createIngestionQueue(options: {
  concurrency: number;
  process: (versionId: string) => Promise<unknown>;
}): IngestionQueue {
  const waiting: string[] = [];
  const known = new Set<string>();
  let running = 0;
  let idleWaiters: Array<() => void> = [];

  const settleIfIdle = () => {
    if (running === 0 && waiting.length === 0) {
      idleWaiters.forEach((resolve) => resolve());
      idleWaiters = [];
    }
  };

  const pump = () => {
    while (running < options.concurrency && waiting.length > 0) {
      const versionId = waiting.shift();
      if (versionId === undefined) break;
      running += 1;
      options
        .process(versionId)
        .catch((err: unknown) => {
          // process() records known failures itself; this is a last line of defence.
          logger.error({ err, versionId }, 'Document processing job crashed');
        })
        .finally(() => {
          running -= 1;
          known.delete(versionId);
          pump();
          settleIfIdle();
        });
    }
  };

  return {
    enqueue(versionId) {
      if (known.has(versionId)) return;
      known.add(versionId);
      waiting.push(versionId);
      pump();
    },
    onIdle() {
      if (running === 0 && waiting.length === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };
}
