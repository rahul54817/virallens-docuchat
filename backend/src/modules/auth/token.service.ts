import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { durationToSeconds } from '../../utils/duration.js';

const ALGORITHM = 'HS256';
const ISSUER = 'docuchat';

export const SESSION_TTL_SECONDS = durationToSeconds(env.JWT_EXPIRES_IN);

/** Signs a session token whose only claim is the user id (`sub`). */
export function signSessionToken(userId: string): string {
  return jwt.sign({}, env.JWT_SECRET, {
    algorithm: ALGORITHM,
    issuer: ISSUER,
    subject: userId,
    expiresIn: SESSION_TTL_SECONDS,
  });
}

/**
 * Returns the user id from a valid token, or null if the token is missing, malformed, expired,
 * signed with another key or algorithm. The algorithm is pinned so "alg: none" tokens are rejected.
 */
export function verifySessionToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM], issuer: ISSUER });
    if (typeof payload === 'string' || typeof payload.sub !== 'string') return null;
    return payload.sub;
  } catch {
    return null;
  }
}
