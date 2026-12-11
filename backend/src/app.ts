import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { originCheck } from './middleware/origin-check.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createChatRouter } from './modules/chat/chat.routes.js';
import type { AnswerFn } from './modules/chat/chat.service.js';
import { createDocumentsRouter } from './modules/documents/documents.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { ingestionQueue } from './services/ingestion.service.js';
import { answerQuestion } from './services/rag.service.js';
import { logger } from './utils/logger.js';

export interface AppOptions {
  /** Overrides AUTH_RATE_LIMIT_MAX (tests use a low value to exercise the limiter). */
  authRateLimitMax?: number;
  /** Overrides background processing of uploads (tests run it explicitly, or not at all). */
  startProcessing?: (versionId: string) => void;
  /** Overrides UPLOAD_RATE_LIMIT_MAX. */
  uploadRateLimitMax?: number;
  /** Overrides the RAG pipeline (tests pass one built on fake AI services). */
  answer?: AnswerFn;
  /** Overrides CHAT_RATE_LIMIT_MAX. */
  chatRateLimitMax?: number;
}

/** Builds the Express app without listening, so tests can drive it with supertest. */
export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  // req.ip must be the real client (forwarded by the Next.js proxy), or every user would share
  // one rate-limit bucket. Only proxies on private networks are trusted (see TRUST_PROXY).
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Health checks run every few seconds; logging them only adds noise.
      autoLogging: { ignore: (req) => req.url === '/api/health' },
    }),
  );

  // This is a JSON API, so the strictest helmet defaults apply.
  app.use(helmet());

  // Browsers normally reach the API through the Next.js same-origin proxy. CORS is only
  // for direct calls, and only from the configured frontend origin. The origin is checked per
  // request: with a plain string, `cors` sends Access-Control-Allow-Origin to every caller.
  app.use(
    cors({
      origin: (origin, callback) => callback(null, origin === env.FRONTEND_ORIGIN),
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(originCheck(env.FRONTEND_ORIGIN));

  app.use('/api/health', healthRouter);
  app.use(
    '/api/auth',
    createAuthRouter({ rateLimitMax: options.authRateLimitMax ?? env.AUTH_RATE_LIMIT_MAX }),
  );
  app.use(
    '/api/documents',
    createDocumentsRouter({
      startProcessing: options.startProcessing ?? ((versionId) => ingestionQueue.enqueue(versionId)),
      uploadRateLimitMax: options.uploadRateLimitMax ?? env.UPLOAD_RATE_LIMIT_MAX,
    }),
  );
  app.use(
    '/api/chat',
    createChatRouter({
      // Real AI clients are created on first use, not here.
      answer: options.answer ?? ((input) => answerQuestion(input)),
      rateLimitMax: options.chatRateLimitMax ?? env.CHAT_RATE_LIMIT_MAX,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
