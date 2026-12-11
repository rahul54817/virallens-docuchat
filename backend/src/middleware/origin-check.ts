import type { RequestHandler } from 'express';
import { forbidden } from '../utils/app-error.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Defense in depth against CSRF, on top of SameSite=Lax cookies: a state-changing request that
 * carries an Origin header must come from the frontend's origin. Requests without Origin
 * (curl, server-to-server) are allowed; they can't ride on a victim's browser cookies.
 */
export function originCheck(allowedOrigin: string): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (!SAFE_METHODS.has(req.method) && origin !== undefined && origin !== allowedOrigin) {
      throw forbidden('Cross-origin request blocked');
    }
    next();
  };
}
