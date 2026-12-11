import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env itself. Same lookup as src/config/env.ts: backend/.env, then repo root.
loadDotenv({
  path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')],
  quiet: true,
});

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` (e.g. in the Docker build) needs no database, so a missing URL is only an
  // error for commands that connect: migrate reports it clearly.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
