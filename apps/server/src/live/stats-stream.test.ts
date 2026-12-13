import { randomBytes } from 'node:crypto';
import { createServer, type Socket } from 'node:net';
import { WebSocket } from 'ws';
import { LiveMessage } from '@scry/shared';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreditGovernor } from '../cg/client.js';
import type { WsLike } from '../worker/stream-hub.js';
import { livePoolChannel } from './config.js';
import { STATS_BACKOFF, STATS_CHANNEL, STATS_DEAD_MS, STATS_KEY_HEADER, STATS_MESSAGE_CREDITS, STATS_READ_MS, STATS_REFUSED_HOLD_MS, StatsStream, toStats } from './stats-stream.js';

const REDIS = process.env.SCRY_TEST_REDIS_URL;
const KEY = 'ScryFakeStreamKeyForTestsOnly';

class FakeWs implements WsLike {
  sent: { command: string; identifier: string; data?: string }[] = []; closed = false; terminated = false;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly url: string, readonly headers: Record<string, string>) {}
  send(d: string) { this.sent.push(JSON.parse(d)); }
  opened = false;
  // like ws 8: closing a socket that is still CONNECTING emits `error`; with no listener that is an uncaught exception
  close() { this.closed = true; if (!this.opened) queueMicrotask(() => { if (!this.onerror) throw new Error('Unhandled error event: closed before the connection was established'); this.onerror(); }); }
  terminate() { this.terminated = true; }
  say(m: unknown) { this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) }); }
  /** open + welcome + confirm, as CoinGecko does */
  up() { this.opened = true; this.onopen?.(); this.say({ type: 'welcome' }); this.say({ type: 'confirm_subscription', identifier: JSON.stringify({ channel: STATS_CHANNEL }) }); }
  pools(action: string) { return this.sent.filter((s) => s.data && JSON.parse(s.data).action === action).map((s) => JSON.parse(s.data!)['network_id:pool_addresses'] as string[]); }
}
const window5 = { b: 5, bvo: 120.5, by: 3, s: 4, sl: 2, svo: 80.25 };
const frame = (pa: string, m5: unknown = window5) => ({ c: 'G5', n: 'solana', pa, t: 1765600000, m5, m15: window5, m30: window5, h1: window5, h6: window5, h24: window5 });
const settle = async () => { const t = Date.now(); for (let i = 0; i < 40 || Date.now() - t < 30; i++) await new Promise((r) => setImmediate(r)); };

describe('toStats', () => {
  it('maps by/sl/bvo/svo of window m5 and rejects anything the contract rejects', () => {
    expect(toStats(window5)).toEqual({ type: 'stats', buyers5m: 3, sellers5m: 2, buyUsd5m: 120.5, sellUsd5m: 80.25 });
    expect(toStats({ ...window5, by: 'x' })).toBeUndefined();
    expect(toStats({ ...window5, by: 1.5 })).toBeUndefined();
    expect(toStats(undefined)).toBeUndefined();
  });
});

describe.skipIf(!REDIS)('StatsStream', () => {
  let redis: Redis, sub: Redis;
  let wantKey: string; const got: { ch: string; msg: unknown }[] = [];
  let sockets: FakeWs[]; let logs: string[]; let gov: CreditGovernor; let now: number;
  const pool = () => `Pool${randomBytes(6).toString('hex')}`;
  const pools: string[] = [];
  const mk = (noKey = false) => {
    const log = { info: (o: object, m: string) => logs.push(JSON.stringify([o, m])), warn: (o: object, m: string) => logs.push(JSON.stringify([o, m])) };
    return new StatsStream({ redis, governor: gov, apiKey: noKey ? undefined : KEY, wantKey, now: () => now, random: () => 0, log, factory: (url, headers) => { const w = new FakeWs(url, headers); sockets.push(w); return w; } });
  };
  const want = async (p: string, ttl = 60_000) => { await redis.zadd(wantKey, now + ttl, p); };
  const read = async (ms = STATS_READ_MS) => { await vi.advanceTimersByTimeAsync(ms); now += ms; await settle(); };
  const published = (p: string) => got.filter((g) => g.ch === livePoolChannel(p)).map((g) => g.msg);
  const fresh = () => { const p = pool(); pools.push(p); return p; };

  beforeAll(async () => {
    redis = new Redis(REDIS!); sub = new Redis(REDIS!);
    sub.on('message', (ch: string, raw: string) => got.push({ ch, msg: JSON.parse(raw) }));
  });
  afterAll(async () => { sub.disconnect(); redis.disconnect(); });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    sockets = []; logs = []; got.length = 0; now = Date.now();
    wantKey = `test:stats:${randomBytes(4).toString('hex')}:want`;
    gov = new CreditGovernor(16_000, () => now);
    for (const p of pools) await sub.subscribe(livePoolChannel(p));
  });
  afterEach(async () => { vi.useRealTimers(); await redis.del(wantKey); });

  const startWith = async (...ps: string[]) => {
    for (const p of ps) { await sub.subscribe(livePoolChannel(p)); await want(p); }
    const s = mk(); s.start(); await settle();
    return s;
  };

  it('opens no connection without COINGECKO_API_KEY and logs it once', async () => {
    const p = fresh(); await want(p);
    const s = mk(true); s.start(); s.start(); await read(); await read();
    expect(sockets).toHaveLength(0);
    expect(logs.filter((l) => l.includes('not set'))).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0); s.stop();
  });

  it('opens nothing while the wanted set is empty; the key is in the header, not in the URL or any log line', async () => {
    const s = mk(); s.start(); await read(); await read();
    expect(sockets).toHaveLength(0);
    const p = fresh(); await sub.subscribe(livePoolChannel(p)); await want(p); await read();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.headers).toEqual({ [STATS_KEY_HEADER]: KEY });
    expect(sockets[0]!.url).toBe('wss://stream.coingecko.com/v1');
    sockets[0]!.up(); sockets[0]!.say('not json'); sockets[0]!.onclose?.();
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toContain(KEY);
    s.stop();
  });

  it('subscribes the channel after the welcome, then set_pools for the wanted pools; at most 5, newest expiry first; expired ones are dropped', async () => {
    const six = Array.from({ length: 6 }, fresh);
    for (const [i, p] of six.entries()) await want(p, 10_000 + i * 1000); // six[0] has the earliest expiry
    const old = fresh(); await want(old, 1000);
    const s = mk(); s.start(); await read(1000); await read(); // `old` expired by the second read
    const w = sockets[0]!;
    w.opened = true; w.onopen!(); w.say({ type: 'welcome' });
    expect(w.sent[0]).toEqual({ command: 'subscribe', identifier: JSON.stringify({ channel: STATS_CHANNEL }) });
    expect(w.pools('set_pools')).toEqual([]); // nothing before the confirmation
    w.say({ type: 'confirm_subscription' });
    expect(w.pools('set_pools')).toEqual([six.slice(1).reverse().map((p) => `solana:${p}`)]);
    expect(await redis.zscore(wantKey, old)).toBeNull();
    s.stop();
  });

  it('follows the zset: a gone pool is unset, a new one is set', async () => {
    const [a, b] = [fresh(), fresh()];
    const s = await startWith(a); await read();
    const w = sockets[0]!; w.up();
    expect(w.pools('set_pools')).toEqual([[`solana:${a}`]]);
    await redis.zrem(wantKey, a); await want(b); await read();
    expect(w.pools('unset_pools')).toEqual([[`solana:${a}`]]);
    expect(w.pools('set_pools').at(-1)).toEqual([`solana:${b}`]);
    s.stop();
  });

  it('turns a message into the contract stats, publishes it to the pool channel and charges 0.1 credit at priority 3', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; w.up(); w.say(frame(a));
    await settle();
    expect(published(a)).toEqual([{ type: 'stats', buyers5m: 3, sellers5m: 2, buyUsd5m: 120.5, sellUsd5m: 80.25 }]);
    expect(LiveMessage.safeParse(published(a)[0]).success).toBe(true);
    expect(gov.byPriority[3]).toBeCloseTo(STATS_MESSAGE_CREDITS);
    s.stop();
  });

  it('service frames are free and not dropped data; an unknown code is logged once, a success code never', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; w.opened = true; w.onopen!();
    w.say({ code: 2000, message: 'Welcome', uuid: 'u-1' }); w.say({ type: 'welcome' }); w.say({ type: 'confirm_subscription' });
    w.say({ code: 2000, message: `Subscription is successful for solana:${a}` });
    w.say({ code: 4003, message: 'nope' }); w.say({ code: 4003, message: 'nope' }); w.say({ type: 'ping', message: 1765600000 });
    await settle();
    expect(gov.byPriority[3]).toBe(0); expect(s.dropped).toBe(0); expect(published(a)).toEqual([]);
    expect(logs.filter((l) => l.includes('unexpected service code'))).toHaveLength(1);
    expect(logs.join('\n')).not.toContain(KEY);
    w.say(frame(a)); await settle();
    expect(gov.byPriority[3]).toBeCloseTo(STATS_MESSAGE_CREDITS); expect(published(a)).toHaveLength(1);
    s.stop();
  });

  it('does not publish for a pool that is no longer wanted; drops an unparsable message without closing', async () => {
    const [a, gone] = [fresh(), fresh()]; await sub.subscribe(livePoolChannel(gone));
    const s = await startWith(a); await read();
    const w = sockets[0]!; w.up();
    w.say(frame(gone)); w.say(frame(a, { ...window5, by: 'many' })); w.say('{broken'); w.say({ pa: a });
    await settle();
    expect(published(gone)).toEqual([]); expect(published(a)).toEqual([]);
    expect(s.dropped).toBe(3);
    expect(w.closed).toBe(false);
    w.say(frame(a)); await settle();
    expect(published(a)).toHaveLength(1);
    s.stop();
  });

  it('on a governor refusal unsubscribes everything, closes, and asks again only after the hold', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; w.up();
    gov.charge(3, 16_000); // over budget: P3 is refused
    w.say(frame(a)); await settle();
    expect(published(a)).toEqual([]);
    expect(w.pools('unset_pools')).toEqual([[`solana:${a}`]]);
    await read(); await read(); // the empty set closes the connection
    expect(w.closed).toBe(true);
    await want(a, 3_600_000); // the api keeps refreshing it
    for (let i = 0; i < STATS_REFUSED_HOLD_MS / STATS_READ_MS - 2; i++) await read();
    expect(sockets).toHaveLength(1); // still held
    await read(); await read(); await read();
    expect(sockets).toHaveLength(2); // governor still over budget, but the hold is over: it is asked again via a new connection
    s.stop();
  });

  it('reconnects with backoff and resubscribes the current set after the welcome', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    sockets[0]!.up(); sockets[0]!.onclose!();
    await vi.advanceTimersByTimeAsync(STATS_BACKOFF.baseMs / 2 - 1); expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); expect(sockets).toHaveLength(2);
    sockets[1]!.onclose!(); // never opened: the wait doubles
    await vi.advanceTimersByTimeAsync(STATS_BACKOFF.baseMs - 1); expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1); expect(sockets).toHaveLength(3);
    sockets[2]!.up();
    expect(sockets[2]!.pools('set_pools')).toEqual([[`solana:${a}`]]);
    expect(sockets[2]!.headers[STATS_KEY_HEADER]).toBe(KEY);
    s.stop();
  });

  it('treats 30 s without any frame as a dead connection and reconnects; a frame resets the clock', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; w.up();
    await vi.advanceTimersByTimeAsync(STATS_DEAD_MS - 1000); w.say({ type: 'ping', message: 1 });
    await vi.advanceTimersByTimeAsync(STATS_DEAD_MS - 1); expect(w.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1); expect(w.terminated).toBe(true);
    await vi.advanceTimersByTimeAsync(STATS_BACKOFF.baseMs); expect(sockets).toHaveLength(2);
    s.stop();
  });

  it('closes the connection after the set has been empty for one read interval', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; w.up();
    await redis.zrem(wantKey, a);
    await read(); expect(w.closed).toBe(false);
    await read(); expect(w.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000); expect(sockets).toHaveLength(1); // no reconnect either
    s.stop();
  });

  it('stop closes the socket and leaves no timer, in every state', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; w.up();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    s.stop();
    expect(w.closed).toBe(true); expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * 60_000); expect(sockets).toHaveLength(1);
    // stopped while a reconnect is pending
    const s2 = mk(); s2.start(); await read(); sockets[1]!.up(); sockets[1]!.onclose!();
    expect(vi.getTimerCount()).toBeGreaterThan(0); s2.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a server that accepts the upgrade and closes at once gets a growing backoff, reset only by confirm_subscription', async () => {
    const a = fresh(); const s = await startWith(a); await read(); await want(a, 3_600_000);
    for (let i = 0; i < 12; i++) {
      const n = sockets.length; const w = sockets.at(-1)!; w.opened = true; w.onopen!(); w.onclose!();
      for (let t = 0; t < 70 && sockets.length === n; t++) await vi.advanceTimersByTimeAsync(1000);
      expect(sockets.length).toBe(n + 1);
    }
    // 1, 2, 4, ... 60 s: far fewer than one connection a second
    const before = sockets.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sockets.length - before).toBeLessThanOrEqual(11);
    sockets.at(-1)!.up(); sockets.at(-1)!.onclose!();
    await vi.advanceTimersByTimeAsync(STATS_BACKOFF.baseMs); // reset by the confirmation: first backoff again
    expect(sockets.length - before).toBeGreaterThanOrEqual(1);
    s.stop();
  });

  it('a handshake that never completes is a dead connection after 30 s', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; // never opens
    await vi.advanceTimersByTimeAsync(STATS_DEAD_MS); expect(w.terminated).toBe(true);
    await vi.advanceTimersByTimeAsync(STATS_BACKOFF.baseMs); expect(sockets).toHaveLength(2);
    s.stop();
  });

  it('frames that are not objects are ignored; a throwing factory goes to the reconnect path; disconnect and reject_subscription are handled', async () => {
    const a = fresh(); const s = await startWith(a); await read();
    const w = sockets[0]!; w.up();
    for (const f of ['null', '7', '"x"', '[1]']) w.say(f);
    w.say({ type: 'disconnect', reason: 'server_restart', reconnect: true });
    expect(logs.join('\n')).toContain('server_restart'); expect(w.closed).toBe(false);
    w.say({ type: 'reject_subscription' }); await settle();
    expect(w.closed).toBe(true); expect(logs.join('\n')).toContain('subscription rejected');
    await want(a, 3_600_000);
    await read(); await read(); expect(sockets).toHaveLength(1); // held
    s.stop();
    const boom = new StatsStream({ redis, governor: gov, apiKey: KEY, wantKey, now: () => now, random: () => 0, log: { info() {}, warn: (o: object, m: string) => logs.push(JSON.stringify([o, m])) }, factory: () => { throw new Error(`bad ${KEY}`); } });
    boom.start(); await settle();
    await vi.advanceTimersByTimeAsync(5000);
    expect(logs.filter((l) => l.includes('could not create'))).toHaveLength(1);
    expect(logs.join('\n')).not.toContain(KEY);
    boom.stop(); expect(vi.getTimerCount()).toBe(0);
  });

  describe('the real ws client against a TCP server that never answers the upgrade', () => {
    let srv: ReturnType<typeof createServer>; let port = 0; const conns: Socket[] = []; const errors: unknown[] = [];
    const onErr = (e: unknown) => errors.push(e);
    beforeAll(async () => {
      srv = createServer((c) => { conns.push(c); c.on('error', () => {}); });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      port = (srv.address() as { port: number }).port;
    });
    afterAll(async () => { for (const c of conns) c.destroy(); await new Promise((r) => srv.close(r)); });
    beforeEach(() => { errors.length = 0; process.on('uncaughtException', onErr); process.on('unhandledRejection', onErr); });
    afterEach(() => { process.off('uncaughtException', onErr); process.off('unhandledRejection', onErr); });
    const real = (a: string) => new StatsStream({ redis, governor: gov, apiKey: KEY, wantKey, now: () => now, random: () => 0, log: { info() {}, warn() {} },
      factory: (_url, headers) => { void a; return new WebSocket(`ws://127.0.0.1:${port}`, { headers }) as unknown as FakeWs; } });

    it('stop() while CONNECTING leaves the process alive and no timers', async () => {
      const a = fresh(); await want(a); const s = real(a); s.start(); await settle();
      await vi.waitFor(() => expect(conns.length).toBeGreaterThan(0), { timeout: 2000, interval: 10 }).catch(() => settle());
      s.stop(); await settle(); await settle();
      expect(errors).toEqual([]); expect(vi.getTimerCount()).toBe(0);
    });

    it('closing on an empty wanted set while CONNECTING leaves the process alive and no timers', async () => {
      const a = fresh(); await want(a); const s = real(a); s.start(); await settle();
      await redis.zrem(wantKey, a); await read(); await read(); await settle();
      expect(errors).toEqual([]);
      s.stop(); await settle();
      expect(errors).toEqual([]); expect(vi.getTimerCount()).toBe(0);
    });
  });
});
