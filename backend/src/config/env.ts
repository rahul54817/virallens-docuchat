import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

// Local dev: read .env from backend/ or the repo root. In Docker, compose injects the variables
// and no file exists, which is fine — dotenv never overrides variables that are already set.
loadDotenv({
  path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')],
  quiet: true,
});

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  BACKEND_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  FRONTEND_ORIGIN: z.url().default('http://localhost:3000'),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgresql:// connection string'),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),

  /** Key for the OpenAI API, or for any OpenAI-compatible API set in OPENAI_BASE_URL. */
  OPENAI_API_KEY: z.string().min(1),
  /**
   * Optional OpenAI-compatible endpoint, e.g. Gemini's
   * https://generativelanguage.googleapis.com/v1beta/openai/. Empty means OpenAI itself.
   */
  OPENAI_BASE_URL: z.preprocess((value) => (value === '' ? undefined : value), z.url().optional()),
  OPENAI_EMBEDDING_MODEL: z.string().min(1).default('text-embedding-3-small'),
  /** Texts sent per embeddings request. */
  EMBEDDING_BATCH_SIZE: z.coerce.number().int().min(1).max(2048).default(64),
  /** Retries for rate limits (429), server errors and dropped connections, with backoff. */
  OPENAI_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(4),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60_000),
  /** Chat model for answers. Must support JSON-schema structured output. */
  OPENAI_CHAT_MODEL: z.string().min(1).default('gpt-4o-mini'),

  /** Chunks retrieved per question. */
  RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(20).default(5),
  /**
   * Minimum cosine similarity for a chunk to be used as context. Depends on the embedding model:
   * ~0.3 suits OpenAI text-embedding-3-small; Gemini gemini-embedding-001 scores unrelated text
   * at ~0.43-0.49, so it needs ~0.5 (measured; see .env.example).
   */
  RELEVANCE_THRESHOLD: z.coerce.number().min(-1).max(1).default(0.3),

  /** Questions a user may ask per minute (each one calls the embedding and chat APIs). */
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  /** Uploads (new documents and new versions) a user may make per hour; each one costs embedding calls. */
  UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  /** Earlier messages sent to the model as conversation context. */
  CHAT_HISTORY_MESSAGES: z.coerce.number().int().min(0).max(20).default(6),
  /** Longest time one answer may take, including retries. */
  CHAT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(90_000),

  JWT_SECRET: z
    .string()
    .min(32, 'must be at least 32 characters')
    // The .env.example placeholder is public, so a token signed with it could be forged by anyone.
    .refine((value) => !value.startsWith('replace-with'), 'still has the .env.example placeholder; generate a random secret'),
  /** Session lifetime, e.g. "15m", "12h", "1d". Also the cookie's max age. */
  JWT_EXPIRES_IN: z
    .string()
    .regex(/^\d+[smhd]$/, 'use a number followed by s, m, h or d (e.g. 1d)')
    .default('1d'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  /** Max login/signup attempts per IP per 15 minutes. */
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  /**
   * Express "trust proxy" setting: how many proxy hops sit in front of the API. The default (1) is the
   * Next.js proxy, which appends the real client IP to X-Forwarded-For; req.ip is that last entry.
   * Increase it only if another proxy (e.g. a load balancer) is added in front of Next.js.
   * Don't trust IP ranges here: browser traffic arrives from private Docker addresses, so trusting
   * private ranges would let clients spoof X-Forwarded-For and get a fresh rate-limit bucket per request.
   */
  TRUST_PROXY: z
    .string()
    .default('1')
    .transform((value) => (/^\d+$/.test(value) ? Number(value) : value)),
  /** Private directory for uploaded PDFs, resolved to an absolute path. Never served statically. */
  STORAGE_DIR: z
    .string()
    .min(1)
    .default('./storage')
    .transform((dir) => path.resolve(dir)),
  /** Largest accepted PDF upload, in megabytes. */
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(200).default(25),

  /** Target chunk length in tokens (cl100k_base, the tokenizer of text-embedding-3-small). */
  CHUNK_SIZE_TOKENS: z.coerce.number().int().min(100).max(8000).default(800),
  /** Tokens of trailing context repeated at the start of the next chunk. Must be < chunk size. */
  CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).default(120),
  /** PDFs with more pages are rejected rather than processed. */
  MAX_PDF_PAGES: z.coerce.number().int().min(1).default(2000),
  /** A version still processing after this long is marked FAILED. */
  PROCESSING_TIMEOUT_MS: z.coerce.number().int().min(1000).default(5 * 60 * 1000),
  /** How many documents are processed at the same time (PDF parsing is CPU and memory heavy). */
  PROCESSING_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
}).refine((env) => env.CHUNK_OVERLAP_TOKENS < env.CHUNK_SIZE_TOKENS, {
  path: ['CHUNK_OVERLAP_TOKENS'],
  message: 'must be smaller than CHUNK_SIZE_TOKENS',
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // Report which variables are wrong, never their values (they may be secrets).
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}

export const env = loadEnv();
