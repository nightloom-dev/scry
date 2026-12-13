import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { LEADER } from '../detector/detector.config.js';

const RENEW = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
const RELEASE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export type LeaderOpts = {
  key?: string; ttlMs?: number; renewMs?: number; retryMs?: number; id?: string;
  onLead: () => void | Promise<void>; onLose: () => void | Promise<void>;
};

/**
 * Redis leader lock (SPEC 5.1: one worker instance runs detector, keeper and sweeps). SET NX PX, renewed by compare-and-pexpire,
 * released by compare-and-del. A failed renewal (or an unreachable Redis) means leadership is lost: `onLose` runs and the instance
 * competes again. The TTL bounds the gap after a crash.
 */
export function leaderLock(redis: Pick<Redis, 'set' | 'eval'>, o: LeaderOpts) {
  const key = o.key ?? LEADER.key, ttl = o.ttlMs ?? LEADER.ttlMs, renew = o.renewMs ?? LEADER.renewMs, retry = o.retryMs ?? LEADER.retryMs;
  const id = o.id ?? randomUUID();
  let leading = false, stopped = false, timer: NodeJS.Timeout | undefined, cur: Promise<void> = Promise.resolve(); // cur: the tick in flight
  const lose = async () => { leading = false; await o.onLose(); };
  const tick = async (): Promise<void> => {
    try {
      // `stopped` is checked after every await: stop() owns onLose and the release from then on
      if (leading) { if ((await redis.eval(RENEW, 1, key, id, ttl)) !== 1 && !stopped) await lose(); }
      else if ((await redis.set(key, id, 'PX', ttl, 'NX')) === 'OK') {
        if (stopped) { await redis.eval(RELEASE, 1, key, id).catch(() => {}); return; } // a SET in flight at stop(): take the key back, never lead
        leading = true; await o.onLead();
      }
    } catch { if (leading && !stopped) await lose().catch(() => {}); }
    if (!stopped) timer = setTimeout(() => void (cur = tick()), leading ? renew : retry);
  };
  return {
    start: () => (cur = tick()),
    isLeader: () => leading,
    async stop() {
      stopped = true; clearTimeout(timer);
      await cur.catch(() => {}); // a tick in flight (its SET, its onLead) ends first: no job starts after stop() resolved
      // onLose first, release after: a successor must not start its jobs while ours are still stopping (if onLose outlives the TTL the key just expires)
      try { if (leading) await lose(); } finally { await redis.eval(RELEASE, 1, key, id).catch(() => {}); } // compare-and-del: harmless when the key is not ours
    },
  };
}
