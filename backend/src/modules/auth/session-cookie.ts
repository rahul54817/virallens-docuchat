import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { SESSION_TTL_SECONDS } from './token.service.js';

export const SESSION_COOKIE = 'docuchat_session';

// HttpOnly: page scripts can't read the token (limits the damage of any XSS).
// SameSite=Lax: the browser doesn't send it on cross-site POSTs, which blocks CSRF.
// Secure: HTTPS-only in production (COOKIE_SECURE=true).
const baseOptions: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.COOKIE_SECURE,
  path: '/',
};

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...baseOptions, maxAge: SESSION_TTL_SECONDS * 1000 });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, baseOptions);
}

export function readSessionCookie(req: Request): string | undefined {
  const value: unknown = req.cookies?.[SESSION_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
