import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { getDatabaseName, getTestDatabaseUrl } from './test-database-url.js';

/** Creates the test database if needed and applies all migrations to it, once per test run. */
export default async function globalSetup(): Promise<void> {
  const testUrl = getTestDatabaseUrl();
  const testName = getDatabaseName(testUrl);

  // Connect to the server's maintenance database to create the test database.
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [testName]);
    if (exists.rowCount === 0) {
      // Identifiers can't be parameterized; testName is validated to match /^[a-z0-9_]+_test$/.
      await admin.query(`CREATE DATABASE "${testName}"`);
    }
  } finally {
    await admin.end();
  }

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
}
