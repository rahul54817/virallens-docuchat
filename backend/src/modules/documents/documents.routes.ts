import { Router } from 'express';
import { requireAuth } from '../../middleware/require-auth.js';
import { uploadPdf } from '../../middleware/upload-pdf.js';
import * as controller from './documents.controller.js';

export const documentsRouter = Router();

// Every document route is private. requireAuth runs before uploadPdf, so an anonymous upload is
// rejected before its body is read.
documentsRouter.use(requireAuth);

documentsRouter.post('/upload', uploadPdf, controller.upload);
documentsRouter.get('/', controller.list);
documentsRouter.get('/:id', controller.getOne);
