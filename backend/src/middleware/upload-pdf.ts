import type { RequestHandler } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import { PDF_MIME_TYPES, unsupportedFileType } from '../modules/documents/pdf-file.js';
import { AppError, badRequest } from '../utils/app-error.js';

export const UPLOAD_FIELD = 'file';

/**
 * Parses a multipart upload holding exactly one PDF in the `file` field into `req.file`.
 *
 * The file is held in memory (at most MAX_UPLOAD_MB) so its bytes can be checked before anything
 * is written to disk. Mount it after `requireAuth`, so anonymous requests are rejected before
 * their body is read.
 */
const parseUpload = multer({
  storage: multer.memoryStorage(),
  // Browsers send UTF-8 file names without declaring a charset; the default (latin1) garbles them.
  defParamCharset: 'utf8',
  limits: {
    fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
    files: 1,
    fields: 5,
    parts: 6,
  },
  fileFilter: (_req, file, accept) => {
    if (PDF_MIME_TYPES.has(file.mimetype)) accept(null, true);
    else accept(unsupportedFileType());
  },
}).single(UPLOAD_FIELD);

export const uploadPdf: RequestHandler = (req, res, next) => {
  parseUpload(req, res, (err: unknown) => {
    if (err === undefined || err === null) {
      next();
      return;
    }
    if (!(err instanceof AppError) && !(err instanceof multer.MulterError)) {
      // Reported to the client as a malformed upload; keep the parser's reason in the logs.
      req.log.warn({ err }, 'Multipart parsing failed');
    }
    next(toUploadError(err));
  });
};

function toUploadError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof multer.MulterError) {
    switch (err.code) {
      case 'LIMIT_FILE_SIZE':
        return new AppError(
          413,
          'FILE_TOO_LARGE',
          `The PDF is too large. The limit is ${env.MAX_UPLOAD_MB} MB.`,
        );
      case 'LIMIT_FILE_COUNT':
      case 'LIMIT_UNEXPECTED_FILE':
        return badRequest(`Upload exactly one PDF in the "${UPLOAD_FIELD}" field`);
      default:
        return badRequest('The upload request is malformed');
    }
  }
  // Anything else at this stage is the multipart parser rejecting a malformed body.
  return badRequest('The upload request is malformed');
}
