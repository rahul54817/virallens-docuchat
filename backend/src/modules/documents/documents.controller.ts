import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middleware/require-auth.js';
import { UPLOAD_FIELD } from '../../middleware/upload-pdf.js';
import { badRequest } from '../../utils/app-error.js';
import { deleteDocument } from './document-deletion.service.js';
import { documentIdParamsSchema, listDocumentsQuerySchema } from './documents.schemas.js';
import * as documentsService from './documents.service.js';

/** Stores the upload, then hands the new version to background processing and returns at once. */
export function createUploadHandler(startProcessing: (versionId: string) => void): RequestHandler {
  return async (req, res) => {
    const user = getAuthUser(req);
    if (!req.file) throw badRequest(`Attach a PDF in the "${UPLOAD_FIELD}" field`);

    const document = await documentsService.uploadDocument(user.id, {
      originalName: req.file.originalname,
      contents: req.file.buffer,
    });
    startProcessing(document.latestVersion.id);
    res.status(201).json({ data: { document } });
  };
}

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

/** Stores a new version of an existing document and hands it to background processing. */
export function createVersionUploadHandler(startProcessing: (versionId: string) => void): RequestHandler {
  return async (req, res) => {
    const user = getAuthUser(req);
    const { id } = documentIdParamsSchema.parse(req.params);
    if (!req.file) throw badRequest(`Attach a PDF in the "${UPLOAD_FIELD}" field`);

    const { document, versionId } = await documentsService.uploadVersion(user.id, id, {
      originalName: req.file.originalname,
      contents: req.file.buffer,
    });
    startProcessing(versionId);
    res.status(201).json({ data: { document } });
  };
}

export const remove: RequestHandler = async (req, res) => {
  const { id } = documentIdParamsSchema.parse(req.params);
  await deleteDocument(getAuthUser(req).id, id);
  res.status(204).end();
};
