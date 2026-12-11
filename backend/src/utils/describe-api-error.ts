import OpenAI from 'openai';

/**
 * A loggable description of an AI API failure: error type and HTTP status only. Never the request
 * or response body, which contain document text and questions.
 */
export function describeApiError(err: unknown): string {
  if (err instanceof OpenAI.APIError) {
    return `${err.constructor.name}${err.status ? ` (HTTP ${err.status})` : ''}`;
  }
  return err instanceof Error ? err.name : 'unknown error';
}
