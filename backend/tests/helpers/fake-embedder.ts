import type { Embedder } from '../../src/services/embedding.service.js';

const DIMENSIONS = 1536;
const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'in', 'to', 'and', 'is', 'for', 'by', 'on', 'what', 'was']);

/**
 * A deterministic stand-in for a real embedding model: a normalized bag of words hashed into
 * 1536 buckets. Texts sharing words get high cosine similarity, so search behaves realistically
 * without calling any API.
 */
export function fakeEmbedding(text: string): number[] {
  const vector: number[] = Array.from({ length: DIMENSIONS }, () => 0);
  const words = text.toLowerCase().match(/\p{L}[\p{L}\p{N}]*|\p{N}+/gu) ?? [];
  for (const word of words) {
    if (STOP_WORDS.has(word)) continue;
    const bucket = hash(word) % DIMENSIONS;
    vector[bucket] = (vector[bucket] ?? 0) + 1;
  }
  if (!vector.some((v) => v !== 0)) vector[0] = 1;
  const length = Math.hypot(...vector);
  return vector.map((v) => v / length);
}

function hash(word: string): number {
  // FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) {
    h ^= word.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export interface RecordingEmbedder extends Embedder {
  /** Every batch of texts passed to embed(). */
  calls: string[][];
}

export function createFakeEmbedder(
  onEmbed?: (texts: string[]) => Promise<void> | void,
): RecordingEmbedder {
  const calls: string[][] = [];
  return {
    calls,
    async embed(texts) {
      calls.push(texts);
      await onEmbed?.(texts);
      return texts.map(fakeEmbedding);
    },
  };
}

export function createFailingEmbedder(error: Error): Embedder {
  return {
    embed: () => Promise.reject(error),
  };
}
