import type { AuthUser } from './auth.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth from the verified session token. The only source of the user id. */
      user?: AuthUser;
    }
  }
}

export {};
