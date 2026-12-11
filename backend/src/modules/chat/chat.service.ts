import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import { EmbeddingError } from '../../services/embedding.service.js';
import { type ChatMessage, LlmError } from '../../services/llm.service.js';
import type { AnswerQuestionInput, RagAnswer } from '../../services/rag.service.js';
import type { ConversationDto, MessageDto } from '../../types/chat.js';
import { SOURCE_DELETED_MESSAGE } from '../documents/document-deletion.service.js';
import type { Pagination } from '../../types/documents.js';
import { AppError, notFound } from '../../utils/app-error.js';
import { logger } from '../../utils/logger.js';
import type {
  CreateConversationInput,
  ListConversationsQuery,
  ListMessagesQuery,
  SendMessageInput,
} from './chat.schemas.js';

/** Runs the RAG pipeline for one question (answerQuestion in production, a fake in tests). */
export type AnswerFn = (input: AnswerQuestionInput) => Promise<RagAnswer>;

export const DEFAULT_TITLE = 'New conversation';
const TITLE_MAX_CHARS = 80;

const conversationSelect = {
  id: true,
  title: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { messages: true } },
} satisfies Prisma.ConversationSelect;

const messageSelect = {
  id: true,
  role: true,
  content: true,
  createdAt: true,
  citations: {
    orderBy: { ordinal: 'asc' },
    select: {
      ordinal: true,
      documentId: true,
      versionId: true,
      chunkId: true,
      pageStart: true,
      pageEnd: true,
      excerpt: true,
      score: true,
      document: { select: { name: true } },
    },
  },
} satisfies Prisma.MessageSelect;

type ConversationRow = Prisma.ConversationGetPayload<{ select: typeof conversationSelect }>;
type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;

export async function createConversation(
  userId: string,
  input: CreateConversationInput,
): Promise<ConversationDto> {
  const conversation = await prisma.conversation.create({
    data: { userId, title: input.title ?? DEFAULT_TITLE },
    select: conversationSelect,
  });
  return toConversationDto(conversation);
}

export async function listConversations(
  userId: string,
  query: ListConversationsQuery,
): Promise<{ conversations: ConversationDto[]; pagination: Pagination }> {
  const where = { userId };
  const [rows, total] = await prisma.$transaction([
    prisma.conversation.findMany({
      where,
      select: conversationSelect,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.conversation.count({ where }),
  ]);
  return {
    conversations: rows.map(toConversationDto),
    pagination: { page: query.page, pageSize: query.pageSize, total },
  };
}

/**
 * Messages in chronological order, newest page first: without `before`, the latest `limit`
 * messages; `nextBefore` fetches the page before them (null when there is none).
 */
export async function listMessages(
  userId: string,
  conversationId: string,
  query: ListMessagesQuery,
): Promise<{ messages: MessageDto[]; nextBefore: string | null }> {
  await findOwnConversation(userId, conversationId);

  let createdBefore: Date | undefined;
  if (query.before) {
    const cursor = await prisma.message.findFirst({
      where: { id: query.before, conversationId },
      select: { createdAt: true },
    });
    if (!cursor) throw notFound('Message not found');
    createdBefore = cursor.createdAt;
  }

  const rows = await prisma.message.findMany({
    where: { conversationId, ...(createdBefore ? { createdAt: { lt: createdBefore } } : {}) },
    select: messageSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
  });
  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit).reverse();
  return {
    messages: page.map(toMessageDto),
    nextBefore: hasMore ? (page[0]?.id ?? null) : null,
  };
}

/**
 * Answers a question in a conversation and stores the exchange.
 *
 * The question and its answer are saved together, only after the answer exists: if the AI service
 * fails, nothing is stored and the user can simply ask again. A "not in your documents" reply is
 * stored as an assistant message without citations.
 */
export async function sendMessage(
  userId: string,
  conversationId: string,
  input: SendMessageInput,
  answer: AnswerFn,
): Promise<{ conversation: ConversationDto; messages: [MessageDto, MessageDto] }> {
  const conversation = await findOwnConversation(userId, conversationId);
  if (input.documentIds) await assertOwnDocuments(userId, input.documentIds);

  const recent = await prisma.message.findMany({
    where: { conversationId },
    select: { role: true, content: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: env.CHAT_HISTORY_MESSAGES,
  });
  const history: ChatMessage[] = recent
    .reverse()
    .map((m) => ({ role: m.role === 'USER' ? 'user' : 'assistant', content: m.content }));
  const previousQuestion = history.findLast((m) => m.role === 'user')?.content;

  const askedAt = new Date();
  const signal = AbortSignal.timeout(env.CHAT_TIMEOUT_MS);
  let result: RagAnswer;
  try {
    result = await answer({
      ownerId: userId,
      question: input.content,
      documentIds: input.documentIds,
      history,
      previousQuestion,
      signal,
    });
  } catch (err) {
    throw toAiError(err, signal);
  }
  // Strictly after the question, so the pair always sorts in order.
  const answeredAt = new Date(Math.max(Date.now(), askedAt.getTime() + 1));

  try {
    const [question, reply] = await prisma.$transaction(async (tx) => {
      const userMessage = await tx.message.create({
        data: { conversationId, role: 'USER', content: input.content, createdAt: askedAt },
        select: messageSelect,
      });
      const assistantMessage = await tx.message.create({
        data: {
          conversationId,
          role: 'ASSISTANT',
          content: result.answer,
          createdAt: answeredAt,
          citations: {
            create: result.citations.map((citation) => ({
              ordinal: citation.label,
              documentId: citation.documentId,
              versionId: citation.versionId,
              chunkId: citation.chunkId,
              pageStart: citation.pageStart,
              pageEnd: citation.pageEnd,
              excerpt: citation.excerpt,
              score: citation.score,
            })),
          },
        },
        select: messageSelect,
      });
      // Touch the conversation (sorting by recent activity) and name it after its first question.
      await tx.conversation.update({
        where: { id: conversationId },
        data: {
          title:
            conversation.title === DEFAULT_TITLE && conversation._count.messages === 0
              ? toTitle(input.content)
              : conversation.title,
        },
      });
      return [userMessage, assistantMessage];
    });

    const updated = await findOwnConversation(userId, conversationId);
    return { conversation: toConversationDto(updated), messages: [toMessageDto(question), toMessageDto(reply)] };
  } catch (err) {
    // A cited document (or the conversation) was deleted while the answer was being generated.
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2003', 'P2025'].includes(err.code)) {
      throw new AppError(409, 'CONFLICT', 'A document or this conversation changed while answering. Please ask again.');
    }
    throw err;
  }
}

/** Another user's conversation is reported as not found, so ids can't be probed. */
async function findOwnConversation(userId: string, conversationId: string): Promise<ConversationRow> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: conversationSelect,
  });
  if (!conversation) throw notFound('Conversation not found');
  return conversation;
}

/** Rejects a document filter naming documents that aren't the user's (or are being deleted). */
async function assertOwnDocuments(userId: string, documentIds: string[]): Promise<void> {
  const unique = [...new Set(documentIds)];
  const owned = await prisma.document.count({
    where: { id: { in: unique }, ownerId: userId, status: { not: 'DELETING' } },
  });
  if (owned !== unique.length) throw notFound('One or more documents were not found');
}

function toAiError(err: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) {
    logger.warn('Answer timed out');
    return new AppError(504, 'AI_TIMEOUT', 'Answering took too long. Please try again.');
  }
  if (err instanceof EmbeddingError || err instanceof LlmError) {
    logger.warn({ detail: err.message }, 'AI service failed while answering');
    return new AppError(
      503,
      'AI_UNAVAILABLE',
      'The AI service is unavailable right now. Please try again in a moment.',
    );
  }
  return err;
}

function toTitle(question: string): string {
  const oneLine = question.replace(/\s+/g, ' ').trim();
  const chars = Array.from(oneLine);
  return chars.length <= TITLE_MAX_CHARS ? oneLine : `${chars.slice(0, TITLE_MAX_CHARS - 1).join('').trimEnd()}…`;
}

function toConversationDto(row: ConversationRow): ConversationDto {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    messageCount: row._count.messages,
  };
}

function toMessageDto(row: MessageRow): MessageDto {
  return {
    id: row.id,
    role: row.role === 'USER' ? 'user' : 'assistant',
    kind: messageKind(row),
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    citations: row.citations.map((c) => ({
      label: c.ordinal,
      documentId: c.documentId,
      documentName: c.document.name,
      versionId: c.versionId,
      chunkId: c.chunkId,
      pageStart: c.pageStart,
      pageEnd: c.pageEnd,
      excerpt: c.excerpt,
      score: c.score,
    })),
  };
}

function messageKind(row: MessageRow): MessageDto['kind'] {
  if (row.role === 'USER') return 'question';
  // Answers are only stored with at least one citation; refusals and redacted answers have none.
  if (row.citations.length > 0) return 'answer';
  return row.content === SOURCE_DELETED_MESSAGE ? 'source_deleted' : 'no_answer';
}
