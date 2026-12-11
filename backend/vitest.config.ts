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
    },
  },
});
