import type { Redis } from 'ioredis';

export const HEARTBEAT_KEY = 'scry:worker:heartbeat';
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const HEARTBEAT_TTL_S = 90;

/** "A detector is running": written by the leader only, so it disappears within the TTL when the leader dies. */
export const writeHeartbeat = (redis: Pick<Redis, 'set'>, now: Date = new Date()) => redis.set(HEARTBEAT_KEY, now.toISOString(), 'EX', HEARTBEAT_TTL_S);

/** ISO time of the last heartbeat; null when the key is absent, malformed or Redis fails. */
export async function readHeartbeat(redis: Pick<Redis, 'get'>): Promise<string | null> {
  try {
    const v = await redis.get(HEARTBEAT_KEY);
    return v && !Number.isNaN(Date.parse(v)) ? v : null;
  } catch {
    return null;
  }
}
