import OpenAI from 'openai';
import { env } from '../config/env.js';

/**
 * Turns texts into embedding vectors. Ingestion and (later) question answering depend on this
 * interface, not on OpenAI directly, so tests substitute a deterministic fake.
 */
export interface Embedder {
  /** One vector per input, in input order, each of length EMBEDDING_DIMENSIONS and unit length. */
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

/** The embedding service failed or returned something unusable. The message is safe to log. */
export class EmbeddingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmbeddingError';
  }
}

/** The part of the OpenAI client this service uses (lets tests pass a stub). */
export interface EmbeddingsClient {
  embeddings: {
    create(
      body: { model: string; input: string[]; dimensions: number; encoding_format: 'float' },
      options?: { signal?: AbortSignal },
    ): Promise<{ data: Array<{ index?: number; embedding: number[] }> }>;
  };
}

export interface OpenAiEmbedderOptions {
  client: EmbeddingsClient;
  model: string;
  dimensions: number;
  batchSize: number;
}

/**
 * Embedder for the OpenAI embeddings API, or any compatible API (e.g. Gemini's). Every response is
 * checked: a wrong count, order, length or a non-numeric value is an error, never stored silently.
 */
export function createOpenAiEmbedder(options: OpenAiEmbedderOptions): Embedder {
  return {
    async embed(texts, signal) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += options.batchSize) {
        const batch = texts.slice(start, start + options.batchSize);
        vectors.push(...(await embedBatch(options, batch, signal)));
      }
      return vectors;
    },
  };
}

async function embedBatch(
  options: OpenAiEmbedderOptions,
  batch: string[],
  signal: AbortSignal | undefined,
): Promise<number[][]> {
  let response: Awaited<ReturnType<EmbeddingsClient['embeddings']['create']>>;
  try {
    response = await options.client.embeddings.create(
      {
        model: options.model,
        input: batch,
        dimensions: options.dimensions,
        // The SDK asks for base64 by default; plain floats work with every compatible API.
        encoding_format: 'float',
      },
      { signal },
    );
  } catch (err) {
    throw new EmbeddingError(`Embeddings request failed: ${describeApiError(err)}`, { cause: err });
  }

  // Some models merge several inputs into one embedding; that must never pass as per-chunk vectors.
  if (response.data.length !== batch.length) {
    throw new EmbeddingError(
      `Embeddings API returned ${response.data.length} vectors for ${batch.length} inputs`,
    );
  }
  // Gemini omits `index` when it is 0 (protobuf JSON drops zero values), so a missing index means 0.
  // The check below still rejects anything that isn't exactly the indexes 0..n-1.
  const indexOf = (item: { index?: number }) => item.index ?? 0;
  const ordered = [...response.data].sort((a, b) => indexOf(a) - indexOf(b));
  return ordered.map((item, position) => {
    if (indexOf(item) !== position) {
      throw new EmbeddingError('Embeddings API returned vectors with unexpected indexes');
    }
    return normalize(validateVector(item.embedding, options.dimensions));
  });
}

function validateVector(vector: unknown, dimensions: number): number[] {
  if (!Array.isArray(vector) || vector.length !== dimensions) {
    const length = Array.isArray(vector) ? vector.length : 'no';
    throw new EmbeddingError(
      `Embedding has ${length} dimensions, expected ${dimensions}. Check that the model supports ` +
        'the "dimensions" parameter and that EMBEDDING_DIMENSIONS matches the database column.',
    );
  }
  if (!vector.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    throw new EmbeddingError('Embedding contains a non-numeric value');
  }
  return vector as number[];
}

/**
 * Scales a vector to unit length. Cosine similarity doesn't need it, but some providers don't
 * normalize shortened embeddings, and unit vectors keep scores comparable across providers.
 */
function normalize(vector: number[]): number[] {
  const length = Math.hypot(...vector);
  if (length === 0) throw new EmbeddingError('Embedding is a zero vector');
  return vector.map((value) => value / length);
}

/** Status and type of an API failure, without request bodies (which contain document text). */
function describeApiError(err: unknown): string {
  if (err instanceof OpenAI.APIError) {
    return `${err.constructor.name}${err.status ? ` (HTTP ${err.status})` : ''}`;
  }
  return err instanceof Error ? err.name : 'unknown error';
}

let defaultEmbedder: Embedder | undefined;

/** The embedder configured from the environment, created on first use. */
export function getDefaultEmbedder(): Embedder {
  if (env.NODE_ENV === 'test') {
    // Tests must never call the real API: a missing fake fails loudly here instead.
    throw new Error('The real embedder is disabled in tests; pass a fake Embedder');
  }
  defaultEmbedder ??= createOpenAiEmbedder({
    client: new OpenAI({
      apiKey: env.OPENAI_API_KEY,
      baseURL: env.OPENAI_BASE_URL,
      // The SDK retries 429s, 5xx and connection errors with backoff, honouring Retry-After.
      maxRetries: env.OPENAI_MAX_RETRIES,
      timeout: env.OPENAI_TIMEOUT_MS,
    }),
    model: env.OPENAI_EMBEDDING_MODEL,
    dimensions: env.EMBEDDING_DIMENSIONS,
    batchSize: env.EMBEDDING_BATCH_SIZE,
  });
  return defaultEmbedder;
}
