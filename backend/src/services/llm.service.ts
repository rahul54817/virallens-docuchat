import OpenAI from 'openai';
import { env } from '../config/env.js';
import { describeApiError } from '../utils/describe-api-error.js';

/**
 * Chat-completion access behind a small interface, so RAG code and its tests don't depend on
 * OpenAI directly (tests substitute a scripted fake). Works with any OpenAI-compatible API.
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface JsonSchemaFormat {
  name: string;
  schema: Record<string, unknown>;
}

export interface ChatModel {
  /** Returns the model's reply, constrained to the given JSON schema, as raw text. */
  generateJson(request: {
    messages: ChatMessage[];
    format: JsonSchemaFormat;
    signal?: AbortSignal;
  }): Promise<string>;
}

/** The model call failed or produced no usable reply. The message is safe to log. */
export class LlmError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LlmError';
  }
}

/** The part of the OpenAI client this service uses (lets tests pass a stub). */
export interface CompletionsClient {
  chat: {
    completions: {
      create(
        body: {
          model: string;
          messages: ChatMessage[];
          temperature: number;
          response_format: {
            type: 'json_schema';
            json_schema: { name: string; strict: true; schema: Record<string, unknown> };
          };
        },
        options?: { signal?: AbortSignal },
      ): Promise<{
        choices: Array<{ finish_reason: string | null; message: { content: string | null } }>;
      }>;
    };
  };
}

export function createOpenAiChatModel(options: { client: CompletionsClient; model: string }): ChatModel {
  return {
    async generateJson({ messages, format, signal }) {
      let completion: Awaited<ReturnType<CompletionsClient['chat']['completions']['create']>>;
      try {
        completion = await options.client.chat.completions.create(
          {
            model: options.model,
            messages,
            // Deterministic as far as the API allows: grounded answers, not creative ones.
            temperature: 0,
            response_format: {
              type: 'json_schema',
              json_schema: { name: format.name, strict: true, schema: format.schema },
            },
          },
          { signal },
        );
      } catch (err) {
        throw new LlmError(`Chat request failed: ${describeApiError(err)}`, { cause: err });
      }

      const choice = completion.choices[0];
      if (!choice) throw new LlmError('Chat API returned no choices');
      // A truncated reply is incomplete JSON at best and a cut-off answer at worst.
      if (choice.finish_reason === 'length') throw new LlmError('Chat reply was cut off (length)');
      const content = choice.message.content;
      if (!content) throw new LlmError(`Chat API returned no content (${choice.finish_reason ?? 'no reason'})`);
      return content;
    },
  };
}


let defaultChatModel: ChatModel | undefined;

/** The chat model configured from the environment, created on first use. */
export function getDefaultChatModel(): ChatModel {
  if (env.NODE_ENV === 'test') {
    // Tests must never call the real API: a missing fake fails loudly here instead.
    throw new Error('The real chat model is disabled in tests; pass a fake ChatModel');
  }
  defaultChatModel ??= createOpenAiChatModel({
    client: new OpenAI({
      apiKey: env.OPENAI_API_KEY,
      baseURL: env.OPENAI_BASE_URL,
      maxRetries: env.OPENAI_MAX_RETRIES,
      timeout: env.OPENAI_TIMEOUT_MS,
    }),
    model: env.OPENAI_CHAT_MODEL,
  });
  return defaultChatModel;
}
