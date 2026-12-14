import type { Redis } from 'ioredis';

const plain = (e: unknown) => {
  const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
  // the original carries the command with its arguments, and the key holds a wallet or a client address: none of it may reach the log
  return new Error(`rate limiter: redis failed (${typeof name === 'string' ? name : 'unknown'}${typeof code === 'string' ? ` ${code}` : ''})`);
};

/**
 * Counts one hit on `key` in a window of `windowS` seconds and returns the count. One atomic step: the key never exists without a TTL.
 * Fails closed: a failing Redis, an error reply for one command inside the transaction and a non-numeric count all throw a plain
 * Error with the error's name and code only (never the key or the command arguments).
 */
export async function windowHit(redis: Redis, key: string, windowS: number): Promise<number> {
  let res;
  try {
    res = await redis.multi().incr(key).expire(key, windowS, 'NX').exec();
  } catch (e) {
    throw plain(e);
  }
  const failed = res?.find(([err]) => err);
  if (failed) throw plain(failed[0]);
  const n = res?.[0]?.[1];
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new Error('rate limiter: redis failed (non-numeric count)');
  return n;
}

/** The one-hour window. */
export const hourlyHit = (redis: Redis, key: string): Promise<number> => windowHit(redis, key, 3600);

/**
 * Retry-After seconds for a key over its limit. Redis answers 0 when under half a second is left and -2 when the key expired
 * meanwhile: both mean "now", so at least 1. Only a key without expiry (-1, not set by the limiter) gets `fallbackS`.
 */
export async function retryAfter(redis: Redis, key: string, fallbackS: number): Promise<number> {
  let ttl: number;
  try { ttl = await redis.ttl(key); } catch (e) { throw plain(e); }
  return ttl === -1 ? fallbackS : Math.max(1, ttl);
}
