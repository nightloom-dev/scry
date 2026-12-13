import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
    const mk = (name: string) => leaderLock(redis, { key, id: `${name}-id`, ttlMs: 400, renewMs: 100, retryMs: 50, onLead: () => { ev.push(`${name}+`); }, onLose: () => { ev.push(`${name}-`); } });
    const a = mk('a'), b = mk('b');
    await a.start(); await b.start();
    expect([a.isLeader(), b.isLeader()]).toEqual([true, false]);
    await wait(900); // several renewals: a keeps the lock beyond its TTL
    expect([a.isLeader(), b.isLeader()]).toEqual([true, false]);
    await a.stop();
    expect([null, 'b-id']).toContain(await redis.get(key)); // released; b (retry 50 ms) may already have taken it on a loaded machine
    await vi.waitFor(() => expect(b.isLeader()).toBe(true), { timeout: 3000 });
    expect(a.isLeader()).toBe(false);
    await b.stop();
    expect(ev).toEqual(['a+', 'a-', 'b+', 'b-']);
  });

  it('a throwing onLose still releases the key on stop', async () => {
    const key = `t${randomBytes(4).toString('hex')}:leader`;
    const a = leaderLock(redis, { key, ttlMs: 60_000, renewMs: 100, retryMs: 50, onLead: () => {}, onLose: () => { throw new Error('boom'); } });
    const b = leaderLock(redis, { key, ttlMs: 60_000, renewMs: 100, retryMs: 50, onLead: () => {}, onLose: () => {} });
    await a.start(); await b.start();
    await expect(a.stop()).rejects.toThrow('boom');
    await vi.waitFor(() => expect(b.isLeader()).toBe(true), { timeout: 3000 }); // far sooner than the 60 s TTL
    await b.stop();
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
