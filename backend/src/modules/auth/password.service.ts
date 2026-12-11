import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { env } from '../../config/env.js';

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, env.BCRYPT_ROUNDS);
}

export function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

/**
 * A real hash of a random string, compared against when the email doesn't exist so a failed login
 * takes the same time either way. Without it, response timing reveals which emails have accounts.
 */
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= bcrypt.hash(randomBytes(16).toString('hex'), env.BCRYPT_ROUNDS);
  return dummyHash;
}
