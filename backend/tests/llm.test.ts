import OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import {
  type CompletionsClient,
  createOpenAiChatModel,
  getDefaultChatModel,
  LlmError,
} from '../src/services/llm.service.js';

type Create = CompletionsClient['chat']['completions']['create'];

function stubClient(impl: Create) {
  const create = vi.fn<Create>(impl);
  return { client: { chat: { completions: { create } } }, create };
}

const format = { name: 'answer', schema: { type: 'object' } };
const messages = [{ role: 'user' as const, content: 'hi' }];

describe('createOpenAiChatModel', () => {
  it('requests strict JSON-schema output at temperature 0 and returns the content', async () => {
    const { client, create } = stubClient(async () => ({
      choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
    }));
    const controller = new AbortController();

    const reply = await createOpenAiChatModel({ client, model: 'gemini-x' }).generateJson({
      messages,
      format,
      signal: controller.signal,
    });

    expect(reply).toBe('{"ok":true}');
    expect(create).toHaveBeenCalledWith(
      {
        model: 'gemini-x',
        messages,
        temperature: 0,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'answer', strict: true, schema: { type: 'object' } },
        },
      },
      { signal: controller.signal },
    );
  });

  it.each([
    ['no choices', { choices: [] }, /no choices/],
    ['a cut-off reply', { choices: [{ finish_reason: 'length', message: { content: '{"answ' } }] }, /cut off/],
    ['empty content', { choices: [{ finish_reason: 'content_filter', message: { content: null } }] }, /no content \(content_filter\)/],
  ])('rejects %s', async (_label, response, message) => {
    const { client } = stubClient(async () => response);

    await expect(
      createOpenAiChatModel({ client, model: 'm' }).generateJson({ messages, format }),
    ).rejects.toThrow(message);
  });

  it('wraps API errors without the request contents', async () => {
    const apiError = new OpenAI.InternalServerError(503, { message: 'x' }, 'overloaded', new Headers());
    const { client } = stubClient(() => Promise.reject(apiError));

    const error = await createOpenAiChatModel({ client, model: 'm' })
      .generateJson({ messages: [{ role: 'user', content: 'confidential question' }], format })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(LlmError);
    expect((error as Error).message).toBe('Chat request failed: InternalServerError (HTTP 503)');
  });
});

describe('getDefaultChatModel', () => {
  it('refuses to create the real chat model in tests', () => {
    expect(() => getDefaultChatModel()).toThrow(/disabled in tests/);
  });
});
