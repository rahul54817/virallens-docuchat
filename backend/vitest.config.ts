import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { getTestDatabaseUrl } from './tests/setup/test-database-url.js';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/setup/global-setup.ts'],
    // Test files share one database and truncate it, so they must not run concurrently.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: getTestDatabaseUrl(),
      JWT_SECRET: 'test-secret-that-is-at-least-32-characters-long',
      // Minimum bcrypt cost keeps the suite fast; production uses BCRYPT_ROUNDS (default 12).
      BCRYPT_ROUNDS: '4',
      // High default so ordinary tests never trip the limiter; one test builds an app with a low limit.
      AUTH_RATE_LIMIT_MAX: '1000',
      FRONTEND_ORIGIN: 'http://localhost:3000',
      COOKIE_SECURE: 'false',
      // Never used for real calls: tests inject fake embedders and chat clients.
      OPENAI_API_KEY: 'test-key-not-used',
      // Uploads go to a throwaway directory that the document tests empty between tests.
      STORAGE_DIR: path.join(os.tmpdir(), 'docuchat-test-storage'),
      // Small limit so the oversized-upload test doesn't need a 25 MB buffer.
      MAX_UPLOAD_MB: '1',
    },
  },
});
