import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { resumePendingDeletions } from './modules/documents/document-deletion.service.js';
import { ingestionQueue, resumePendingIngestion } from './services/ingestion.service.js';
import { logger } from './utils/logger.js';

const app = createApp();

// Re-queue uploads whose processing a restart interrupted. This runs before the server accepts
// requests, so it can't mistake a brand-new upload's job for an abandoned one.
// Finish deletions a failure or restart interrupted (those documents are already hidden and unsearchable).
const deleted = await resumePendingDeletions();
if (deleted > 0) logger.info({ count: deleted }, 'Finished pending document deletions');

const resumed = await resumePendingIngestion((versionId) => ingestionQueue.enqueue(versionId));
if (resumed > 0) logger.info({ count: resumed }, 'Resumed pending document processing');

const server = app.listen(env.BACKEND_PORT, () => {
  logger.info({ port: env.BACKEND_PORT, env: env.NODE_ENV }, 'Backend listening');
});

function shutdown(signal: string): void {
  logger.info({ signal }, 'Shutting down');
  server.close((err) => {
    if (err) logger.error({ err }, 'Error during shutdown');
    prisma
      .$disconnect()
      .catch((disconnectErr: unknown) => logger.error({ err: disconnectErr }, 'Error closing database'))
      .finally(() => process.exit(err ? 1 : 0));
  });
  // Don't hang forever on open keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  process.exit(1);
});
