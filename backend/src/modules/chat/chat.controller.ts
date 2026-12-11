import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middleware/require-auth.js';
import {
  conversationIdParamsSchema,
  createConversationSchema,
  listConversationsQuerySchema,
  listMessagesQuerySchema,
  sendMessageSchema,
} from './chat.schemas.js';
import * as chatService from './chat.service.js';

export const createConversation: RequestHandler = async (req, res) => {
  const input = createConversationSchema.parse(req.body ?? {});
  const conversation = await chatService.createConversation(getAuthUser(req).id, input);
  res.status(201).json({ data: { conversation } });
};

export const listConversations: RequestHandler = async (req, res) => {
  const query = listConversationsQuerySchema.parse(req.query);
  res.json({ data: await chatService.listConversations(getAuthUser(req).id, query) });
};

export const listMessages: RequestHandler = async (req, res) => {
  const { id } = conversationIdParamsSchema.parse(req.params);
  const query = listMessagesQuerySchema.parse(req.query);
  res.json({ data: await chatService.listMessages(getAuthUser(req).id, id, query) });
};

export function createSendMessageHandler(answer: chatService.AnswerFn): RequestHandler {
  return async (req, res) => {
    const { id } = conversationIdParamsSchema.parse(req.params);
    const input = sendMessageSchema.parse(req.body);
    const result = await chatService.sendMessage(getAuthUser(req).id, id, input, answer);
    res.status(201).json({ data: result });
  };
}
