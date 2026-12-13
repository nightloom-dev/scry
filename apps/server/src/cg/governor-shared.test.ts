import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CG_SYNC_TIMEOUT_MS, CgClient, CreditGovernor, DAY_MS, type CgFetch, type GovernorRedis } from './client.js';

const REDIS = process.env.SCRY_TEST_REDIS_URL;
const B = 1000;

describe.skipIf(!REDIS)('shared credit governor (Redis)', () => {
  let redis: Redis;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  const t = { v: 5 * DAY_MS + 3_600_000 }; // 01:00 UTC: pace 41.7, P3 off above 91.7 spent
  const made: CreditGovernor[] = [];
  const spy = { calls: 0, down: false };
  const wrapped: GovernorRedis = {
    eval: async (...a: Parameters<Redis['eval']>) => {
      spy.calls++;
      if (spy.down) throw new Error('redis down');
      return redis.eval(...a);
    },
  };
  const mk = (r: GovernorRedis = wrapped) => {
    const g = new CreditGovernor(B, () => t.v, { redis: r, prefix, syncMs: 3_600_000 });
    made.push(g);
    return g;
  };
  const day = () => Math.floor(t.v / DAY_MS);
  const key = (d = day()) => `${prefix}cg:credits:${d}`;

  beforeAll(() => { redis = new Redis(REDIS!); });
  afterEach(async () => {
    await Promise.all(made.splice(0).map((g) => g.stop()));
    spy.down = false; spy.calls = 0; t.v = 5 * DAY_MS + 3_600_000;
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
  });
  afterAll(() => { redis.disconnect(); });

  it('two governors see each other after a sync and both refuse P3, although alone neither would', async () => {
    const a = mk(), b = mk();
    a.charge(3, 60); b.charge(3, 60); // alone: 60 < 91.7 ahead limit
    expect(a.allows(3)).toBe(true); expect(b.allows(3)).toBe(true);
    await a.sync(); await b.sync(); await a.sync();
    expect(a.spent).toBe(120); expect(b.spent).toBe(120);
    expect(a.allows(3)).toBe(false); expect(b.allows(3)).toBe(false);
    expect(a.byPriority[3]).toBe(120);
    expect(await redis.pttl(key())).toBeGreaterThan(DAY_MS); // TTL about two days
  });

  it('fractions: ten WebSocket messages are 1 credit in the shared total (integer tenths in Redis)', async () => {
    const a = mk(), b = mk();
    for (let i = 0; i < 10; i++) a.charge(2, 0.1);
    await a.sync(); await b.sync();
    expect(await redis.hget(key(), 'p2')).toBe('10');
    expect(b.byPriority[2]).toBe(1);
  });

  it('Redis down at start and during work: local behaviour, delta pushed once when it returns', async () => {
    spy.down = true;
    const a = mk();
    await a.start(); // fails quietly
    a.charge(1, 5); a.charge(3, 70);
    await a.sync();
    expect(a.spent).toBe(75); expect(a.allows(3)).toBe(true); // local, as before
    a.charge(3, 30);
    expect(a.allows(3)).toBe(false);
    spy.down = false;
    await a.sync(); await a.sync(); // a second sync must not push the delta again
    const h = await redis.hgetall(key());
    expect({ p1: h.p1, p3: h.p3 }).toEqual({ p1: '50', p3: '1000' });
    expect(Object.keys(h).filter((k) => k.startsWith('s:'))).toHaveLength(1); // one seq field for this process
    expect(a.spent).toBe(105);
  });

  it('a restart starts from the shared total', async () => {
    const a = mk(); a.charge(3, 80); await a.stop();
    const b = mk(); await b.start();
    expect(b.spent).toBe(80);
    expect(b.allows(3)).toBe(true); b.charge(3, 20);
    expect(b.allows(3)).toBe(false);
  });

  it('day rollover: new day starts at zero for both, late deltas go to the old day key only', async () => {
    const a = mk(), b = mk();
    t.v = 6 * DAY_MS - 1000; // 23:59:59
    const d0 = day();
    a.charge(3, 10); await a.sync(); await b.sync();
    a.charge(3, 7); // unpushed at midnight
    t.v = 6 * DAY_MS + 1; // a's and b's clocks pass midnight
    expect(a.spent).toBe(0); expect(b.spent).toBe(0);
    await a.sync(); await b.sync();
    expect(a.spent).toBe(0); expect(b.spent).toBe(0);
    expect(await redis.hget(key(d0), 'p3')).toBe('170');
    expect(await redis.hlen(key(day()))).toBe(0); // nothing leaked into the new day
    a.charge(3, 1); await a.sync(); await b.sync();
    expect(b.spent).toBe(1);
  });

  it('hot path: charge, allows and level make no Redis call between syncs; a CgClient.get costs none either', async () => {
    const a = mk();
    await a.sync();
    spy.calls = 0;
    const fetch: CgFetch = async () => ({ status: 200, headers: { get: () => null }, json: async () => ({}) });
    const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: a, fetch, sleep: async () => {} });
    for (let i = 0; i < 5; i++) await cg.get(`/x${i}`, {}, { ttlSec: 0, priority: 3 });
    a.level(); a.allows(3); void a.spent;
    expect(spy.calls).toBe(0);
    expect(a.spent).toBe(5);
    await a.sync();
    expect(spy.calls).toBe(1);
  });

  it('a hung Redis does not block: sync fails after the timeout and the delta is kept', async () => {
    vi.useFakeTimers();
    try {
      const hung: GovernorRedis = { eval: () => new Promise(() => {}) };
      const a = mk(hung);
      a.charge(3, 4);
      const p = a.sync();
      await vi.advanceTimersByTimeAsync(CG_SYNC_TIMEOUT_MS + 1);
      await p;
      expect(a.spent).toBe(4);
    } finally { vi.useRealTimers(); }
  });

  it('stop: timer cleared, final push done, no timer left', async () => {
    vi.useFakeTimers();
    try {
      const a = new CreditGovernor(B, () => t.v, { redis: wrapped, prefix, syncMs: 5000 });
      await a.start();
      expect(vi.getTimerCount()).toBe(1);
      a.charge(1, 3);
      await a.stop();
      expect(vi.getTimerCount()).toBe(0);
      expect(await redis.hget(key(), 'p1')).toBe('30');
    } finally { vi.useRealTimers(); }
  });

  // `lost`: the command reaches Redis (applied) but the reply is lost; `late`: it times out first and is delivered later.
  const flaky = () => {
    const f = { mode: 'ok' as 'ok' | 'lost' | 'late', later: [] as (() => Promise<unknown>)[] };
    const r: GovernorRedis = {
      eval: async (...a: Parameters<Redis['eval']>) => {
        if (f.mode === 'ok') return redis.eval(...a);
        if (f.mode === 'lost') { await redis.eval(...a); throw new Error('reply lost'); }
        f.later.push(() => redis.eval(...a));
        throw new Error('timed out');
      },
    };
    return { f, r, deliver: async () => { for (const d of f.later.splice(0)) await d(); } };
  };
  const total = async (k = key()) => { const h = await redis.hgetall(k); return ['p0', 'p1', 'p2', 'p3'].reduce((n, p) => n + Number(h[p] ?? 0), 0) / 10; };

  it('N lost replies with 1 credit each give exactly N in Redis', async () => {
    const { f, r } = flaky(); const a = mk(r);
    f.mode = 'lost';
    for (let i = 0; i < 10; i++) { a.charge(3, 1); await a.sync(); }
    f.mode = 'ok'; await a.sync();
    expect(await total()).toBe(10); expect(a.spent).toBe(10);
  });

  it('a stall where commands time out and are delivered later gives the exact total', async () => {
    const { f, r, deliver } = flaky(); const a = mk(r);
    f.mode = 'late';
    for (let i = 0; i < 6; i++) { a.charge(2, 1); a.charge(2, 0.1); await a.sync(); }
    await deliver(); // late originals arrive first
    f.mode = 'ok'; await a.sync(); await deliver(); await a.sync();
    expect(await total()).toBe(6.6);
  });

  it('a duplicate of an already applied job changes nothing', async () => {
    const { f, r, deliver } = flaky(); const a = mk(r);
    f.mode = 'late'; a.charge(1, 5); await a.sync();
    f.mode = 'ok'; await a.sync(); // retry applies it
    await deliver(); await deliver(); // the original arrives afterwards, twice
    expect(await total()).toBe(5);
  });

  it('two governors with interleaved failures still sum exactly', async () => {
    const x = flaky(), y = flaky(); const a = mk(x.r), b = mk(y.r);
    for (let i = 0; i < 12; i++) {
      x.f.mode = i % 3 === 0 ? 'lost' : i % 3 === 1 ? 'late' : 'ok';
      y.f.mode = i % 2 === 0 ? 'ok' : 'lost';
      a.charge(3, 1); b.charge(2, 0.5);
      await a.sync(); await b.sync();
      if (i % 4 === 3) await x.deliver();
    }
    x.f.mode = 'ok'; y.f.mode = 'ok';
    await a.sync(); await b.sync(); await a.sync(); await x.deliver(); await a.sync();
    expect(await total()).toBe(18);
    expect(a.spent).toBe(18); expect(b.spent).toBe(18);
  });

  it('a retry after rollover lands in the old day key and never in the new one', async () => {
    const { f, r } = flaky(); const a = mk(r);
    t.v = 6 * DAY_MS - 1000; const d0 = day();
    f.mode = 'lost'; a.charge(3, 4); await a.sync();
    t.v = 6 * DAY_MS + 1000;
    a.charge(3, 2); await a.sync(); // old job still pending, fails again
    f.mode = 'ok'; await a.sync(); await a.sync();
    expect(await total(key(d0))).toBe(4);
    expect(await total(key(day()))).toBe(2);
    expect(a.spent).toBe(2);
  });
});
