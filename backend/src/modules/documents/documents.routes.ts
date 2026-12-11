import { Router } from 'express';
import { createRateLimiter } from '../../middleware/rate-limit.js';
import { getAuthUser, requireAuth } from '../../middleware/require-auth.js';
import { uploadPdf } from '../../middleware/upload-pdf.js';
import * as controller from './documents.controller.js';

export interface DocumentsRouterOptions {
  /** Starts background processing of a newly uploaded version. */
  startProcessing: (versionId: string) => void;
  /** Uploads per user per hour. */
  uploadRateLimitMax: number;
}

export function createDocumentsRouter(options: DocumentsRouterOptions): Router {
  const router = Router();

  // Every document route is private. requireAuth runs before uploadPdf, so an anonymous upload is
  // rejected before its body is read.
  router.use(requireAuth);

  // Every upload is stored and costs embedding calls. Counted per user; runs before the body is read.
  const uploadLimiter = createRateLimiter({
    windowMs: 60 * 60 * 1000,
    limit: options.uploadRateLimitMax,
    message: 'You have uploaded a lot of files recently. Please wait a while before uploading more.',
    keyGenerator: (req) => `user:${getAuthUser(req).id}`,
  });

  router.post('/upload', uploadLimiter, uploadPdf, controller.createUploadHandler(options.startProcessing));
  router.get('/', controller.list);
  router.get('/:id', controller.getOne);
  router.post('/:id/versions', uploadLimiter, uploadPdf, controller.createVersionUploadHandler(options.startProcessing));
  router.delete('/:id', controller.remove);

  return router;
}
