import { Router } from 'express';
import { requireAuth } from '../../middleware/require-auth.js';
import { uploadPdf } from '../../middleware/upload-pdf.js';
import * as controller from './documents.controller.js';

export interface DocumentsRouterOptions {
  /** Starts background processing of a newly uploaded version. */
  startProcessing: (versionId: string) => void;
}

export function createDocumentsRouter(options: DocumentsRouterOptions): Router {
  const router = Router();

  // Every document route is private. requireAuth runs before uploadPdf, so an anonymous upload is
  // rejected before its body is read.
  router.use(requireAuth);

  router.post('/upload', uploadPdf, controller.createUploadHandler(options.startProcessing));
  router.get('/', controller.list);
  router.get('/:id', controller.getOne);
  router.post('/:id/versions', uploadPdf, controller.createVersionUploadHandler(options.startProcessing));
  router.delete('/:id', controller.remove);

  return router;
}
