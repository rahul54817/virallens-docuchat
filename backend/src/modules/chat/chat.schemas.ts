import { z } from 'zod';

export const QUESTION_MAX_CHARS = 2000;

export const conversationIdParamsSchema = z.object({
  id: z.uuid('Invalid conversation id'),
});

export const createConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const listConversationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const listMessagesQuerySchema = z.object({
  /** Return messages older than this message (cursor from the previous page). */
  before: z.uuid('Invalid cursor').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const sendMessageSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, 'Ask a question')
      .max(QUESTION_MAX_CHARS, `Questions are limited to ${QUESTION_MAX_CHARS} characters`),
    /** Optional: only search these documents (they must be the user's own). */
    documentIds: z.array(z.uuid('Invalid document id')).min(1).max(50).optional(),
  })
  .strict();

export type CreateConversationInput = z.infer<typeof createConversationSchema>;
export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;
