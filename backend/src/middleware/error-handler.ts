import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import type { ApiErrorBody } from '../types/api.js';
import { AppError } from '../utils/app-error.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.path} not found`));
};

/** Errors raised by express.json() carry a `type` and `status`. */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return typeof err === 'object' && err !== null && 'type' in err && 'status' in err;
}

/**
 * Prisma codes meaning the database can't be reached right now (not a bug in the query):
 * unreachable, connect timeout, operation timeout, connection closed, pool exhausted.
 */
const DATABASE_UNAVAILABLE_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);

function isDatabaseUnavailable(err: unknown): boolean {
  return (
    (err instanceof Prisma.PrismaClientKnownRequestError && DATABASE_UNAVAILABLE_CODES.has(err.code)) ||
    err instanceof Prisma.PrismaClientInitializationError
  );
}

/**
 * Maps every error to a consistent JSON body. Only AppError messages reach the client; everything
 * else becomes a generic 500 so internal details (stack traces, SQL, file paths) never leak.
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  const requestId = typeof req.id === 'string' ? req.id : undefined;
  let status = 500;
  let body: ApiErrorBody['error'] = {
    code: 'INTERNAL_ERROR',
    message: 'Something went wrong. Please try again.',
  };

  if (err instanceof AppError) {
    status = err.statusCode;
    body = { code: err.code, message: err.message };
    if (err.details !== undefined) body.details = err.details;
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      code: 'VALIDATION_ERROR',
      message: 'Invalid request',
      details: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    };
  } else if (isDatabaseUnavailable(err)) {
    status = 503;
    body = {
      code: 'SERVICE_UNAVAILABLE',
      message: 'The service is temporarily unavailable. Please try again in a moment.',
    };
  } else if (isBodyParserError(err) && err.type === 'entity.parse.failed') {
    status = 400;
    body = { code: 'INVALID_JSON', message: 'Request body is not valid JSON' };
  } else if (isBodyParserError(err) && err.type === 'entity.too.large') {
    status = 413;
    body = { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
  }

  if (status >= 500) {
    req.log.error({ err }, 'Unhandled error');
  } else {
    req.log.warn({ code: body.code, status }, body.message);
  }

  if (requestId) body.requestId = requestId;
  res.status(status).json({ error: body } satisfies ApiErrorBody);
};
