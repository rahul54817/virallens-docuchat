import { env } from '../config/env.js';

/**
 * Serializes an embedding into pgvector's text format ('[0.1,0.2,...]'), to be passed as a query
 * parameter and cast with `::vector` in SQL. Validating here means a malformed embedding fails loudly
 * instead of being stored or compared silently.
 */
export function toVectorLiteral(values: readonly number[]): string {
  if (values.length !== env.EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Embedding has ${values.length} dimensions, expected ${env.EMBEDDING_DIMENSIONS}`,
    );
  }
  for (const value of values) {
    if (!Number.isFinite(value)) throw new Error('Embedding contains a non-finite value');
  }
  return `[${values.join(',')}]`;
}
