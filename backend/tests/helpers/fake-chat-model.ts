import type { ChatMessage, ChatModel } from '../../src/services/llm.service.js';

export interface RecordingChatModel extends ChatModel {
  /** The messages of every request, in order. */
  requests: ChatMessage[][];
}

/** A chat model whose reply is computed by `reply` from the request's messages. */
export function createFakeChatModel(reply: (messages: ChatMessage[]) => unknown): RecordingChatModel {
  const requests: ChatMessage[][] = [];
  return {
    requests,
    async generateJson({ messages }) {
      requests.push(messages);
      const value = reply(messages);
      return typeof value === 'string' ? value : JSON.stringify(value);
    },
  };
}

/** Replies "answered" citing the given source numbers. */
export const answering = (answer: string, sources: number[]) =>
  createFakeChatModel(() => ({ status: 'answered', answer, sources }));

/** The user message of a request (the one holding the sources and question). */
export function userMessage(messages: ChatMessage[]): string {
  return messages.at(-1)?.content ?? '';
}
