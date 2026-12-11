import path from 'node:path';
import { config as loadDotenv } from 'dotenv';

/**
 * Tests run against a separate database: the configured one with a `_test` suffix
 * (e.g. docuchat → docuchat_test). Tests truncate tables, so this refuses to return anything else.
 */
export function getTestDatabaseUrl(): string {
  loadDotenv({
    path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')],
    quiet: true,
  });

  const base = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!base) throw new Error('Set DATABASE_URL (or TEST_DATABASE_URL) to run the tests');

  const url = new URL(base);
  const name = url.pathname.replace(/^\//, '');
  const testName = name.endsWith('_test') ? name : `${name}_test`;
  if (!/^[a-z0-9_]+_test$/.test(testName)) {
    throw new Error(`Refusing to use "${testName}" as a test database`);
  }
  url.pathname = `/${testName}`;
  return url.toString();
}

export function getDatabaseName(databaseUrl: string): string {
  return new URL(databaseUrl).pathname.replace(/^\//, '');
}
