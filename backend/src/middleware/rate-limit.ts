import { rateLimit } from 'express-rate-limit';
import { AppError } from '../utils/app-error.js';

/** Limits requests per client IP; over the limit the error handler returns a JSON 429. */
export function createRateLimiter(options: { windowMs: number; limit: number; message: string }) {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new AppError(429, 'RATE_LIMITED', options.message));
    },
  });
}
