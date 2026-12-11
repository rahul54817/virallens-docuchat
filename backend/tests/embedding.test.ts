import OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import {
  createOpenAiEmbedder,
  EmbeddingError,
  type EmbeddingsClient,
  getDefaultEmbedder,
} from '../src/services/embedding.service.js';

const DIMENSIONS = 4;

/** A stub API client that returns `respond(inputs)` and records each request. */
function stubClient(respond: (inputs: string[]) => Array<{ index?: number; embedding: number[] }>) {
  const create = vi.fn<EmbeddingsClient['embeddings']['create']>(async (body) => ({
    data: respond(body.input),
  }));
  return { client: { embeddings: { create } }, create };
}

const unitVectors = (inputs: string[]) =>
  inputs.map((_, index) => ({ index, embedding: [3, 4, 0, 0] }));

describe('createOpenAiEmbedder', () => {
  it('sends texts in batches with the model, dimensions and float encoding', async () => {
    const { client, create } = stubClient(unitVectors);
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 2 });

    const vectors = await embedder.embed(['a', 'b', 'c']);

    expect(vectors).toHaveLength(3);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0]?.[0]).toEqual({
      model: 'm',
      input: ['a', 'b'],
      dimensions: DIMENSIONS,
      encoding_format: 'float',
    });
    expect(create.mock.calls[1]?.[0].input).toEqual(['c']);
  });

  it('returns unit-length vectors', async () => {
    const { client } = stubClient(unitVectors);
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });

    const [vector] = await embedder.embed(['a']);

    expect(vector).toEqual([0.6, 0.8, 0, 0]);
  });

  it('puts vectors back in input order when the API returns them shuffled', async () => {
    const { client } = stubClient(() => [
      { index: 1, embedding: [0, 1, 0, 0] },
      { index: 0, embedding: [1, 0, 0, 0] },
    ]);
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });

    expect(await embedder.embed(['first', 'second'])).toEqual([
      [1, 0, 0, 0],
      [0, 1, 0, 0],
    ]);
  });

  it('accepts a missing index on the first vector, as Gemini sends it (index 0 omitted)', async () => {
    const { client } = stubClient(() => [
      { embedding: [1, 0, 0, 0] },
      { index: 1, embedding: [0, 1, 0, 0] },
    ]);
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });

    expect(await embedder.embed(['first', 'second'])).toEqual([
      [1, 0, 0, 0],
      [0, 1, 0, 0],
    ]);
  });

  it('rejects ambiguous indexes (two vectors claiming the same position)', async () => {
    const { client } = stubClient(() => [{ embedding: [1, 0, 0, 0] }, { embedding: [0, 1, 0, 0] }]);
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });

    await expect(embedder.embed(['a', 'b'])).rejects.toThrow(/unexpected indexes/);
  });

  it('rejects a response with fewer vectors than inputs (e.g. a model that merges inputs)', async () => {
    const { client } = stubClient(() => [{ index: 0, embedding: [1, 0, 0, 0] }]);
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });

    await expect(embedder.embed(['a', 'b'])).rejects.toThrow(/1 vectors for 2 inputs/);
  });

  it('rejects vectors of the wrong length, pointing at the dimensions setting', async () => {
    const { client } = stubClient((inputs) => inputs.map((_, index) => ({ index, embedding: [1, 0, 0] })));
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });

    const error = await embedder.embed(['a']).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(EmbeddingError);
    expect((error as Error).message).toMatch(/3 dimensions, expected 4.*EMBEDDING_DIMENSIONS/s);
  });

  it('rejects non-numeric and zero vectors', async () => {
    const nan = stubClient(() => [{ index: 0, embedding: [Number.NaN, 0, 0, 0] }]);
    const zero = stubClient(() => [{ index: 0, embedding: [0, 0, 0, 0] }]);
    const options = { model: 'm', dimensions: DIMENSIONS, batchSize: 10 };

    await expect(createOpenAiEmbedder({ client: nan.client, ...options }).embed(['a'])).rejects.toThrow(
      EmbeddingError,
    );
    await expect(createOpenAiEmbedder({ client: zero.client, ...options }).embed(['a'])).rejects.toThrow(
      /zero vector/,
    );
  });

  it('wraps API errors without including the request (which holds document text)', async () => {
    const apiError = new OpenAI.RateLimitError(429, { message: 'quota' }, 'quota exceeded', new Headers());
    const client: EmbeddingsClient = { embeddings: { create: () => Promise.reject(apiError) } };
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });

    const error = await embedder.embed(['secret document text']).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(EmbeddingError);
    expect((error as Error).message).toBe('Embeddings request failed: RateLimitError (HTTP 429)');
    expect((error as Error).cause).toBe(apiError);
  });

  it('passes the abort signal to the API call', async () => {
    const { client, create } = stubClient(unitVectors);
    const embedder = createOpenAiEmbedder({ client, model: 'm', dimensions: DIMENSIONS, batchSize: 10 });
    const controller = new AbortController();

    await embedder.embed(['a'], controller.signal);

    expect(create.mock.calls[0]?.[1]).toEqual({ signal: controller.signal });
  });
});

describe('getDefaultEmbedder', () => {
  it('refuses to create the real embedder in tests', () => {
    expect(() => getDefaultEmbedder()).toThrow(/disabled in tests/);
  });
});
