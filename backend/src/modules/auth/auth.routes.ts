import { Router } from 'express';
import { createRateLimiter } from '../../middleware/rate-limit.js';
import { requireAuth } from '../../middleware/require-auth.js';
import * as controller from './auth.controller.js';

export function createAuthRouter(options: { rateLimitMax: number }): Router {
  const router = Router();

  // Brute-force protection for the endpoints that check passwords or create accounts.
  const credentialsLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: options.rateLimitMax,
    message: 'Too many attempts. Please wait a few minutes and try again.',
  });

  router.post('/signup', credentialsLimiter, controller.signup);
  router.post('/login', credentialsLimiter, controller.login);
  router.post('/logout', controller.logout);
  router.get('/me', requireAuth, controller.me);

  return router;
}
