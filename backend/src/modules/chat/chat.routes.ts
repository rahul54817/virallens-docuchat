import { Router } from 'express';
import { createRateLimiter } from '../../middleware/rate-limit.js';
import { getAuthUser, requireAuth } from '../../middleware/require-auth.js';
import * as controller from './chat.controller.js';
import type { AnswerFn } from './chat.service.js';

export interface ChatRouterOptions {
  answer: AnswerFn;
  /** Questions per user per minute. */
  rateLimitMax: number;
}

export function createChatRouter(options: ChatRouterOptions): Router {
  const router = Router();
  router.use(requireAuth);

  // Every question costs embedding and chat API calls; limit per user (all callers are logged in).
  const questionLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: options.rateLimitMax,
    message: 'You are asking questions too quickly. Please wait a moment and try again.',
    keyGenerator: (req) => `user:${getAuthUser(req).id}`,
  });

  router.post('/conversations', controller.createConversation);
  router.get('/conversations', controller.listConversations);
  router.get('/conversations/:id/messages', controller.listMessages);
  router.post(
    '/conversations/:id/messages',
    questionLimiter,
    controller.createSendMessageHandler(options.answer),
  );

  return router;
}
