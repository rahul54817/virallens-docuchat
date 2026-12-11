import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middleware/require-auth.js';
import { UPLOAD_FIELD } from '../../middleware/upload-pdf.js';
import { badRequest } from '../../utils/app-error.js';
import { documentIdParamsSchema, listDocumentsQuerySchema } from './documents.schemas.js';
import * as documentsService from './documents.service.js';

export const upload: RequestHandler = async (req, res) => {
  const user = getAuthUser(req);
  if (!req.file) throw badRequest(`Attach a PDF in the "${UPLOAD_FIELD}" field`);

  const document = await documentsService.uploadDocument(user.id, {
    originalName: req.file.originalname,
    contents: req.file.buffer,
  });
  res.status(201).json({ data: { document } });
};

export const list: RequestHandler = async (req, res) => {
  const query = listDocumentsQuerySchema.parse(req.query);
  const result = await documentsService.listDocuments(getAuthUser(req).id, query);
  res.json({ data: result });
};

export const getOne: RequestHandler = async (req, res) => {
  const { id } = documentIdParamsSchema.parse(req.params);
  const document = await documentsService.getDocument(getAuthUser(req).id, id);
  res.json({ data: { document } });
};
