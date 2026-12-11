import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * The single Prisma client for the process (Prisma 7 talks to Postgres through the `pg` driver
 * adapter). Vector columns are not supported by Prisma's query API, so chunk writes and similarity
 * search use `prisma.$queryRaw` / `$executeRaw` with tagged templates, which are always parameterized.
 */
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});

/** Resolves if the database answers a trivial query, rejects otherwise. */
export async function checkDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}
