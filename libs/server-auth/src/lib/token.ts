import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time comparison of a caller-provided value against the required
 * local access token. Both sides are hashed to a fixed-length digest first, so
 * neither the byte comparison nor the input lengths leak timing information
 * about the secret (a plain `===`/`!==` short-circuits on the first differing
 * byte, enabling a remote timing attack over a tunnel).
 *
 * Returns false for a missing, empty, or non-string provided value.
 */
export function tokenMatches(provided: unknown, required: string): boolean {
  if (typeof provided !== 'string' || provided.length === 0) {
    return false;
  }
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(required).digest();
  return timingSafeEqual(a, b);
}
