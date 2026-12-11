import type { RequestHandler } from 'express';
import { getUserById } from '../modules/auth/auth.service.js';
import { clearSessionCookie, readSessionCookie } from '../modules/auth/session-cookie.js';
import { verifySessionToken } from '../modules/auth/token.service.js';
import { unauthorized } from '../utils/app-error.js';

/**
 * Authenticates the request from the session cookie and sets `req.user`. Everything downstream
 * takes the user id from `req.user.id` and nowhere else.
 *
 * The user is re-loaded from the database on each request, so a deleted account loses access
 * immediately instead of when its token expires.
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const token = readSessionCookie(req);
  const userId = token ? verifySessionToken(token) : null;
  if (!userId) {
    if (token) clearSessionCookie(res);
    throw unauthorized();
  }

  const user = await getUserById(userId);
  if (!user) {
    clearSessionCookie(res);
    throw unauthorized();
  }

  req.user = { id: user.id, name: user.name, email: user.email };
  next();
};

/** For handlers behind requireAuth: returns the user or fails loudly if the middleware is missing. */
export function getAuthUser(req: Express.Request) {
  if (!req.user) throw unauthorized();
  return req.user;
}
