import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { type Embedder, getDefaultEmbedder } from './embedding.service.js';
import { type ChatMessage, type ChatModel, getDefaultChatModel, LlmError } from './llm.service.js';
import { ANSWER_FORMAT, buildAnswerMessages, createBoundary, type PromptSource } from './rag-prompt.js';
import { type RetrievedChunk, searchChunks } from './vector-search.service.js';

/**
 * Retrieval-augmented answers with citations.
 *
 *   question → embedding → owner-scoped search (active, READY versions only) → relevance threshold
 *   → grounded prompt → model JSON → server-side validation → answer + citations
 *
 * "A wrong answer is worse than no answer": the result is a refusal whenever nothing relevant is
 * retrieved, the model reports insufficient context, or the model cites no source it was given.
 * Citations are built only from retrieved chunk metadata.
 */

export const NO_ANSWER_MESSAGE =
  "I couldn't find enough information in your documents to answer that question.";

/** Longest excerpt shown with a citation. */
const EXCERPT_MAX_CHARS = 500;

export interface Citation {
  /** The [n] number used in the answer text. */
  label: number;
  documentId: string;
  documentName: string;
  versionId: string;
  chunkId: string;
  pageStart: number;
  pageEnd: number;
  excerpt: string;
  /** Cosine similarity between the question and this chunk. */
  score: number;
}

export type NoAnswerReason = 'NO_RELEVANT_CHUNKS' | 'MODEL_INSUFFICIENT_CONTEXT' | 'NO_VALID_CITATIONS';

export type RagAnswer =
  | { status: 'answered'; answer: string; citations: Citation[] }
  | { status: 'no_answer'; answer: string; citations: []; reason: NoAnswerReason };

export interface AnswerQuestionInput {
  /** From the verified session only. */
  ownerId: string;
  question: string;
  /** Optional: restrict retrieval to these documents (still owner-scoped). */
  documentIds?: string[];
  /** Earlier turns of the conversation, oldest first (plain text, no sources). */
  history?: ChatMessage[];
  /**
   * The previous question in the conversation. A follow-up ("and in Q4?") often can't be matched
   * on its own, so retrieval also searches with it combined with this text, keeping the better match.
   */
  previousQuestion?: string;
  signal?: AbortSignal;
}

export interface RagDependencies {
  embedder: Embedder;
  chatModel: ChatModel;
  topK: number;
  relevanceThreshold: number;
}

const modelReplySchema = z.object({
  status: z.enum(['answered', 'insufficient_context']),
  answer: z.string(),
  sources: z.array(z.number().int()),
});

export async function answerQuestion(
  input: AnswerQuestionInput,
  deps: RagDependencies = defaultDependencies(),
): Promise<RagAnswer> {
  const question = input.question.trim();
  if (question === '') throw new Error('Question must not be empty');

  const retrieved = await retrieve(input, question, deps);
  const relevant = retrieved.filter((chunk) => chunk.score >= deps.relevanceThreshold);
  logger.debug(
    { retrieved: retrieved.length, relevant: relevant.length, bestScore: retrieved[0]?.score },
    'Retrieval finished',
  );
  if (relevant.length === 0) return noAnswer('NO_RELEVANT_CHUNKS');

  const sources = relevant.map((chunk, i) => ({ label: i + 1, chunk }));
  const raw = await deps.chatModel.generateJson({
    messages: buildAnswerMessages({
      question,
      sources: sources.map(({ label, chunk }): PromptSource => ({ label, ...chunk })),
      boundary: createBoundary(),
      history: input.history,
    }),
    format: ANSWER_FORMAT,
    signal: input.signal,
  });
  const reply = parseModelReply(raw);
  if (reply.status === 'insufficient_context') return noAnswer('MODEL_INSUFFICIENT_CONTEXT');

  // Keep only numbers of sources that were actually provided, in first-cited order.
  const byLabel = new Map(sources.map((source) => [source.label, source.chunk]));
  const citedLabels = [...new Set(reply.sources)].filter((label) => byLabel.has(label));
  // An answer that can't be traced to a retrieved source is not returned.
  if (citedLabels.length === 0) return noAnswer('NO_VALID_CITATIONS');

  const answer = removeUnknownMarkers(reply.answer, new Set(citedLabels)).trim();
  if (answer === '') return noAnswer('NO_VALID_CITATIONS');

  return {
    status: 'answered',
    answer,
    citations: citedLabels.map((label) =>
      toCitation(label, byLabel.get(label) as RetrievedChunk, question),
    ),
  };
}

/**
 * Owner-scoped search for the question. With a previous question, the question is also searched
 * combined with it (both embedded in one request); each chunk keeps its best score, so a follow-up
 * finds its context while a change of topic still matches on the question alone.
 */
async function retrieve(
  input: AnswerQuestionInput,
  question: string,
  deps: RagDependencies,
): Promise<RetrievedChunk[]> {
  const previous = input.previousQuestion?.trim();
  const queries = previous ? [question, `${previous}\n${question}`] : [question];
  const embeddings = await deps.embedder.embed(queries, input.signal);
  if (embeddings.length !== queries.length) throw new Error('Embedder returned the wrong number of vectors');

  const best = new Map<string, RetrievedChunk>();
  for (const embedding of embeddings) {
    const results = await searchChunks({
      ownerId: input.ownerId,
      embedding,
      topK: deps.topK,
      documentIds: input.documentIds,
    });
    for (const chunk of results) {
      const seen = best.get(chunk.chunkId);
      if (!seen || chunk.score > seen.score) best.set(chunk.chunkId, chunk);
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, deps.topK);
}

function defaultDependencies(): RagDependencies {
  return {
    embedder: getDefaultEmbedder(),
    chatModel: getDefaultChatModel(),
    topK: env.RETRIEVAL_TOP_K,
    relevanceThreshold: env.RELEVANCE_THRESHOLD,
  };
}

function noAnswer(reason: NoAnswerReason): RagAnswer {
  return { status: 'no_answer', answer: NO_ANSWER_MESSAGE, citations: [], reason };
}

function parseModelReply(raw: string): z.infer<typeof modelReplySchema> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new LlmError('Chat reply was not valid JSON', { cause: err });
  }
  const parsed = modelReplySchema.safeParse(json);
  if (!parsed.success) throw new LlmError('Chat reply did not match the answer format');
  return parsed.data;
}

/** Drops [n] markers that don't refer to a cited, provided source (e.g. an invented [7]). */
function removeUnknownMarkers(answer: string, valid: Set<number>): string {
  return answer.replace(/\s?\[(\d+)\]/g, (marker, n: string) => (valid.has(Number(n)) ? marker : ''));
}

function toCitation(label: number, chunk: RetrievedChunk, question: string): Citation {
  return {
    label,
    documentId: chunk.documentId,
    documentName: chunk.documentName,
    versionId: chunk.versionId,
    chunkId: chunk.chunkId,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    excerpt: toExcerpt(chunk.content, question),
    score: chunk.score,
  };
}

const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

/**
 * The part of a chunk most related to the question, quoted verbatim ("…" marks a cut):
 * 1. Split the chunk into blocks (paragraphs, or a whole table, separated by blank lines); a
 *    heading or caption is kept with the block it introduces.
 * 2. Pick the block with the highest density of question keywords, so a short exact match beats a
 *    long block that merely mentions the words. A table therefore comes with its header row.
 * 3. A block longer than EXCERPT_MAX_CHARS is narrowed to the best sentences or rows inside it.
 */
export function toExcerpt(content: string, question: string): string {
  const text = content.trim();
  if (text.length <= EXCERPT_MAX_CHARS) return text;

  const terms = new Set(keywords(question));
  const blocks = attachHeadings(text.split(/\n\s*\n/).filter((block) => block.trim() !== ''));
  const best = bestIndex(blocks, terms);
  const block = (blocks[best] ?? text).trim();
  const before = best > 0;
  const after = best < blocks.length - 1;
  if (block.length <= EXCERPT_MAX_CHARS) return withEllipses(block, before, after);
  return narrow(block, terms, before, after);
}

/** A short line without closing punctuation (a heading or caption) joins the block after it. */
function attachHeadings(blocks: string[]): string[] {
  const result: string[] = [];
  let pending = '';
  for (const block of blocks) {
    const trimmed = block.trim();
    const isHeading = trimmed.length <= 100 && !trimmed.includes('\n') && !/[.!?;|]$/.test(trimmed);
    if (isHeading) {
      pending = pending ? `${pending}\n\n${trimmed}` : trimmed;
    } else {
      result.push(pending ? `${pending}\n\n${trimmed}` : trimmed);
      pending = '';
    }
  }
  if (pending) result.push(pending);
  return result;
}

/** Within one long block: the best sentence or line, widened with neighbours up to the limit. */
function narrow(block: string, terms: Set<string>, before: boolean, after: boolean): string {
  const pieces = Array.from(sentenceSegmenter.segment(block), (s) => s.segment).flatMap((segment) =>
    segment.split(/(?<=\n)/),
  );
  const best = bestIndex(pieces, terms);
  let start = best;
  let end = best + 1;
  const length = () => pieces.slice(start, end).join('').length;
  // Prefer what follows the match, then fill with what precedes it.
  while (end < pieces.length && length() + (pieces[end]?.length ?? 0) <= EXCERPT_MAX_CHARS) end++;
  while (start > 0 && length() + (pieces[start - 1]?.length ?? 0) <= EXCERPT_MAX_CHARS) start--;

  let excerpt = pieces.slice(start, end).join('').trim();
  let cutAtEnd = after || end < pieces.length;
  if (excerpt.length > EXCERPT_MAX_CHARS) {
    // A single sentence longer than the limit.
    const cut = excerpt.slice(0, EXCERPT_MAX_CHARS);
    const lastSpace = cut.lastIndexOf(' ');
    excerpt = (lastSpace > EXCERPT_MAX_CHARS * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd();
    cutAtEnd = true;
  }
  return withEllipses(excerpt, before || start > 0, cutAtEnd);
}

/** Index of the text with the most distinct question keywords per √(its keyword count). */
function bestIndex(texts: string[], terms: Set<string>): number {
  let best = 0;
  let bestScore = -1;
  texts.forEach((text, i) => {
    const words = keywords(text);
    const matches = new Set(words.filter((w) => terms.has(w))).size;
    const score = matches === 0 ? 0 : matches / Math.sqrt(words.length);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

function withEllipses(text: string, before: boolean, after: boolean): string {
  return `${before ? '…' : ''}${text}${after ? '…' : ''}`;
}

/** Words too common to say anything about relevance. */
const STOP_WORDS = new Set(
  'a an and are as at be been but by can could did do does for from had has have how i if in into is it its may of on or our should so than that the their them then there these they this those to was we were what when where which who whom why will with would you your'.split(
    ' ',
  ),
);

function keywords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP_WORDS.has(w));
}
