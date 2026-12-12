import type { Redis } from 'ioredis';

/** Counts one hit on `key` in a one-hour window and returns the count. One atomic step: the key never exists without a TTL. */
export async function hourlyHit(redis: Redis, key: string): Promise<number> {
  const res = await redis.multi().incr(key).expire(key, 3600, 'NX').exec();
  return Number(res?.[0]?.[1]);
}
