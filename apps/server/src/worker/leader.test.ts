import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LEADER_STOP_WAIT_MS, leaderLock } from './leader.js';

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

  it('stop() while a SET is in flight: no onLead, the key is taken back; onLose runs once and sees its own key', async () => {
    const key = `t${randomBytes(4).toString('hex')}:leader`;
    let leads = 0, loses = 0, seen: string | null = null;
    const slow = { set: (async (...a: Parameters<Redis['set']>) => { const r = await (redis.set as (...x: unknown[]) => Promise<unknown>)(...a); await wait(100); return r; }) as Redis['set'], eval: redis.eval.bind(redis) as Redis['eval'] };
    const a = leaderLock(slow, { key, id: 'a-id', ttlMs: 5000, renewMs: 50, retryMs: 50, onLead: () => { leads++; }, onLose: () => { loses++; } });
    const started = a.start();
    await wait(30); // the SET has reached Redis, its answer is pending
    await a.stop();
    await started;
    expect([leads, loses]).toEqual([0, 0]);
    expect(await redis.get(key)).toBeNull();
    const b = leaderLock(redis, { key, id: 'b-id', ttlMs: 5000, renewMs: 50, retryMs: 50, onLead: () => {}, onLose: async () => { seen = await redis.get(key); loses++; } });
    await b.start();
    await b.stop();
    expect(seen).toBe('b-id'); // released after onLose, not before
    expect(loses).toBe(1);
    expect(await redis.get(key)).toBeNull();
  });

  it('a renewal that returns 0 during stop() does not call onLose a second time', async () => {
    const key = `t${randomBytes(4).toString('hex')}:leader`;
    let loses = 0;
    let slowRenew = false;
    const wrapped = { set: redis.set.bind(redis) as Redis['set'], eval: (async (...x: unknown[]) => { if (slowRenew) await wait(100); return (redis.eval as (...y: unknown[]) => Promise<unknown>)(...x); }) as Redis['eval'] };
    const a = leaderLock(wrapped, { key, id: 'a-id', ttlMs: 5000, renewMs: 30, retryMs: 30, onLead: () => {}, onLose: async () => { loses++; await wait(20); } });
    await a.start();
    slowRenew = true;
    await wait(80); // a renewal is in flight
    await redis.set(key, 'someone-else'); // it will answer 0
    const stopping = a.stop();
    await stopping;
    await wait(200);
    expect(loses).toBe(1);
    await redis.del(key);
  });

  it('stop() while onLead is still running waits for it: onLead ends, then onLose, then the release; nothing runs after', async () => {
    const key = `t${randomBytes(4).toString('hex')}:leader`;
    const ev: string[] = [];
    let keyAtLose: string | null = null;
    const a = leaderLock(redis, { key, id: 'a-id', ttlMs: 5000, renewMs: 50, retryMs: 50,
      onLead: async () => { ev.push('lead>'); await wait(150); ev.push('lead<'); },
      onLose: async () => { keyAtLose = await redis.get(key); ev.push('lose'); } });
    const started = a.start();
    await wait(30); // inside onLead
    await a.stop();
    ev.push(`stopped:${await redis.get(key)}`);
    await started;
    await wait(150);
    expect(ev).toEqual(['lead>', 'lead<', 'lose', 'stopped:null']);
    expect(keyAtLose).toBe('a-id');
  });

  it('stop() returns within the bound when onLead hangs, and the lock is released', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const key = `t${randomBytes(4).toString('hex')}:leader`;
      let lost = 0;
      const a = leaderLock(redis, { key, id: 'a-id', ttlMs: 60_000, renewMs: 50, retryMs: 50, onLead: () => new Promise<void>(() => {}), onLose: () => { lost++; } });
      void a.start();
      await vi.waitFor(async () => expect(await redis.get(key)).toBe('a-id'), { interval: 5 }); // the SET went through, onLead hangs
      let done = false;
      const stopping = a.stop().then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(LEADER_STOP_WAIT_MS - 1);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      await stopping;
      expect(lost).toBe(1);
      expect(await redis.get(key)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
