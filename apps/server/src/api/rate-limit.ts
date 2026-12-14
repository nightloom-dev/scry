import type { Redis } from 'ioredis';

/**
 * Counts one hit on `key` in a one-hour window and returns the count. One atomic step: the key never exists without a TTL.
 * A Redis failure is rethrown as a plain Error with the error's name and code only: the original carries the command with its
 * arguments, and the key holds a wallet or a client address, which must not reach the log.
 */
export async function hourlyHit(redis: Redis, key: string): Promise<number> {
  try {
    const res = await redis.multi().incr(key).expire(key, 3600, 'NX').exec();
    return Number(res?.[0]?.[1]);
  } catch (e) {
    const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
    // eslint-disable-next-line preserve-caught-error -- the cause carries the command and the key: dropping it is the point
    throw new Error(`rate limiter: redis failed (${typeof name === 'string' ? name : 'unknown'}${typeof code === 'string' ? ` ${code}` : ''})`);
  }
}
