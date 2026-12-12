import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { leaderLock } from './leader.js';

const REDIS = process.env.SCRY_TEST_REDIS_URL;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!REDIS)('worker leader lock (Redis)', () => {
  let redis: Redis;
  beforeAll(() => { redis = new Redis(REDIS!); });
  afterAll(() => { redis.disconnect(); });

  it('only one of two instances leads; the other takes over after release', async () => {
    const key = `t${randomBytes(4).toString('hex')}:leader`;
    const ev: string[] = [];
    const mk = (name: string) => leaderLock(redis, { key, ttlMs: 400, renewMs: 100, retryMs: 50, onLead: () => { ev.push(`${name}+`); }, onLose: () => { ev.push(`${name}-`); } });
    const a = mk('a'), b = mk('b');
    await a.start(); await b.start();
    expect([a.isLeader(), b.isLeader()]).toEqual([true, false]);
    await wait(900); // several renewals: a keeps the lock beyond its TTL
    expect([a.isLeader(), b.isLeader()]).toEqual([true, false]);
    await a.stop();
    expect(await redis.get(key)).toBeNull();
    await wait(200);
    expect(b.isLeader()).toBe(true);
    await b.stop();
    expect(ev).toEqual(['a+', 'a-', 'b+', 'b-']);
  });

  it('loses leadership when the key is taken away', async () => {
    const key = `t${randomBytes(4).toString('hex')}:leader`;
    let lost = 0;
    const a = leaderLock(redis, { key, ttlMs: 400, renewMs: 50, retryMs: 50, onLead: () => {}, onLose: () => { lost++; } });
    await a.start();
    await redis.set(key, 'someone-else');
    await wait(150);
    expect(lost).toBeGreaterThanOrEqual(1);
    await a.stop();
    expect(await redis.get(key)).toBe('someone-else'); // never deletes a foreign lock
    await redis.del(key);
  });
});
