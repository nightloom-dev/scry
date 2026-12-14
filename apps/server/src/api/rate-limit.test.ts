import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { retryAfter, windowHit } from './rate-limit.js';

const REDIS = process.env.SCRY_TEST_REDIS_URL;
const WALLET_MARK = 'WalletAddr1111111111111111111111111111111111';
const fake = (exec: () => Promise<unknown>, ttl = async () => 0) => ({ multi: () => { const m = { incr: () => m, expire: () => m, exec }; return m; }, ttl }) as unknown as Redis;
const cmdErr = (msg: string) => Object.assign(new Error(msg), { name: 'ReplyError', code: 'OOM', command: { name: 'incr', args: [`scry:rl:quote:${WALLET_MARK}`] } });

describe('windowHit fails closed', () => {
  const key = `scry:rl:quote:${WALLET_MARK}`;
  const text = async (r: Redis) => { const e = await windowHit(r, key, 60).catch((x: unknown) => x as Error); expect(e).toBeInstanceOf(Error); return e as Error; };
  it('throws on an error reply for one command inside the transaction, without the key or arguments', async () => {
    const e = await text(fake(async () => [[cmdErr(`OOM ${WALLET_MARK}`), null], [null, 1]]));
    expect(e.message).toBe('rate limiter: redis failed (ReplyError OOM)');
    expect(Object.keys(e)).toEqual([]);
    expect(e.cause).toBeUndefined();
  });
  it('throws on a non-numeric count and on an aborted transaction', async () => {
    expect((await text(fake(async () => [[null, undefined], [null, 1]]))).message).toContain('non-numeric');
    expect((await text(fake(async () => [[null, 'x'], [null, 1]]))).message).toContain('non-numeric');
    expect((await text(fake(async () => null))).message).toContain('non-numeric');
  });
  it('a failing ttl lookup is plain too', async () => {
    const e = await retryAfter(fake(async () => [], async () => { throw cmdErr(WALLET_MARK); }), key, 60).catch((x: unknown) => x as Error) as Error;
    expect(e.message).toBe('rate limiter: redis failed (ReplyError OOM)');
  });
});

describe('retryAfter', () => {
  it.each([[0, 1], [-2, 1], [-1, 77], [30, 30]])('remaining time %i gives %i (fallback 77)', async (ttl, want) => {
    expect(await retryAfter(fake(async () => [], async () => ttl), 'k', 77)).toBe(want);
  });
});

describe.skipIf(!REDIS)('windowHit (Redis)', () => {
  let redis: Redis;
  const prefix = `t-${Math.random().toString(36).slice(2, 10)}:`;
  beforeAll(() => { redis = new Redis(REDIS!); });
  afterAll(async () => { const ks = await redis.keys(`${prefix}*`); if (ks.length) await redis.del(...ks); redis.disconnect(); });
  it('counts, and sets the expiry of the given window on the key it creates', async () => {
    expect(await windowHit(redis, `${prefix}a`, 60)).toBe(1);
    expect(await windowHit(redis, `${prefix}a`, 60)).toBe(2);
    expect(await windowHit(redis, `${prefix}b`, 3600)).toBe(1);
    const [a, b] = [await redis.ttl(`${prefix}a`), await redis.ttl(`${prefix}b`)];
    expect(a > 0 && a <= 60).toBe(true);
    expect(b > 60 && b <= 3600).toBe(true);
  });
  it('a real error reply inside the transaction throws (a key holding a list: INCR fails, EXPIRE succeeds)', async () => {
    await redis.rpush(`${prefix}list`, 'x');
    const e = await windowHit(redis, `${prefix}list`, 60).catch((x: unknown) => x as Error) as Error;
    expect(e.message).toMatch(/^rate limiter: redis failed \(ReplyError/);
    expect(e.message).not.toContain(prefix);
  });
  it('retryAfter on real keys: missing key and a normal remaining time', async () => {
    expect(await retryAfter(redis, `${prefix}none`, 60)).toBe(1);
    await redis.set(`${prefix}noexp`, '1');
    expect(await retryAfter(redis, `${prefix}noexp`, 60)).toBe(60);
    await redis.set(`${prefix}ttl`, '1', 'EX', 40);
    const w = await retryAfter(redis, `${prefix}ttl`, 60);
    expect(w > 35 && w <= 40).toBe(true);
  });
});
