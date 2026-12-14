import { WSOL_MINT } from '@scry/shared';
import { getAddressDecoder, getAddressEncoder } from '@solana/kit';
import { drizzle } from 'drizzle-orm/postgres-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { devices, incidents, installs, watches } from '../db/schema.js';
import { Detector } from '../detector/detector.js';
import { createTestDb } from '../testdb.js';
import { SignalEngine, type EngineEvent, type Signal } from '../detector/engine.js';
import { objectKey, type WatchRow } from '../detector/detector.js';
import type { Rpc } from '../rpc/client.js';
import { createAttribution } from './cgjobs.js';
import { ATTRIBUTION_MIN_INTERVAL_MS, PAIR_DELAY_MS, RESOLVE_BACKOFF, TX_RETRY_MS } from './feed.config.js';
import { PoolFeed } from './pool-feed.js';
import { Seen } from './seen.js';
import type { CgClient } from '../cg/client.js';
import type { StreamHub } from './stream-hub.js';

const dec = getAddressDecoder();
const key = (n: number) => dec.decode(new Uint8Array(32).fill(n)) as string; // synthetic addresses only
const [POOL, MINT, QUOTE, BVAULT, QVAULT, OTHER] = [key(1), key(2), WSOL_MINT, key(4), key(5), key(6)];
const OBJECT = objectKey('mainnet', MINT);
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

function poolData(mint = MINT): Uint8Array {
  const d = new Uint8Array(300);
  const set = (o: number, k: string) => d.set(Uint8Array.from(addrBytes(k)), o);
  set(43, mint); set(75, QUOTE); set(139, BVAULT); set(171, QVAULT);
  return d;
}
const enc = getAddressEncoder();
const addrBytes = (k: string) => enc.encode(k as never);
const vaultData = (mint: string, amount: bigint) => { const d = new Uint8Array(165); d.set(addrBytes(mint), 0); new DataView(d.buffer).setBigUint64(64, amount, true); return d; };
const mintData = () => { const d = new Uint8Array(82); d[44] = 6; return d; };

class FakeRpc {
  slot = 10; base = 1_000_000n; quote = 1_000_000n; calls = 0; fail = false; poolBytes = poolData(); txs = new Map<string, unknown>(); txCalls: string[] = [];
  asRpc = this as unknown as Rpc;
  getMultipleAccounts = (addrs: string[]) => ({
    send: async () => {
      this.calls++;
      if (this.fail) throw new Error('timeout');
      const one = (a: string) => ({ [POOL]: this.poolBytes, [MINT]: mintData(), [BVAULT]: vaultData(MINT, this.base), [QVAULT]: vaultData(QUOTE, this.quote) } as Record<string, Uint8Array>)[a];
      return { context: { slot: BigInt(this.slot) }, value: addrs.map((a) => { const d = one(a); return d ? { data: [b64(d), 'base64'] } : null; }) };
    },
  });
  getTransaction = (sig: string) => ({ send: async () => { this.txCalls.push(sig); return this.txs.get(sig) ?? null; } });
}

/** tx with its own token-balance changes of the two vaults (raw amounts). */
const tx = (signer: string, base: [bigint, bigint], quote: [bigint, bigint]) => ({
  transaction: { message: { accountKeys: [signer, BVAULT, QVAULT] } },
  meta: {
    err: null,
    preTokenBalances: [{ accountIndex: 1, uiTokenAmount: { amount: String(base[0]) } }, { accountIndex: 2, uiTokenAmount: { amount: String(quote[0]) } }],
    postTokenBalances: [{ accountIndex: 1, uiTokenAmount: { amount: String(base[1]) } }, { accountIndex: 2, uiTokenAmount: { amount: String(quote[1]) } }],
  },
});

const watch = (o: Partial<WatchRow> = {}): WatchRow => ({
  id: 'w1', wallet: 'W', mint: MINT, pool: POOL, cluster: 'mainnet', dex: 'pumpswap', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1n, symbol: 'T', drill: false, ...o,
});

function setup(o: { guardCalls?: boolean; seen?: Seen } = {}) {
  const rpc = new FakeRpc();
  const engine = new SignalEngine();
  engine.track(OBJECT, { kind: 'pool', cp: true });
  const events: EngineEvent[] = []; const signals: Signal[] = [];
  const detector = { ingest: async (ev: EngineEvent) => { events.push(ev); const s = engine.ingest(ev); signals.push(...s); return s; } } as unknown as import('../detector/detector.js').Detector;
  const hub = { sync: vi.fn() } as unknown as StreamHub;
  const attribute = vi.fn(async () => {});
  const warn = vi.fn();
  let clock = 1_000_000;
  const feed = new PoolFeed({ detector, hub, rpc: () => rpc.asRpc, now: () => clock, solUsd: () => 100, attribute, seen: o.seen, log: { warn } });
  const vault = (kind: 'b' | 'q', slot: number, amount: bigint, rx = clock) =>
    feed.onNotify('mainnet', `${kind}|${POOL}`, { context: { slot }, value: { data: [b64(vaultData(kind === 'b' ? MINT : QUOTE, amount)), 'base64'] } }, rx);
  const logs = (sig: string, slot: number, ix: string) =>
    feed.onNotify('mainnet', `l|${POOL}`, { context: { slot }, value: { signature: sig, err: null, logs: [`Program log: Instruction: ${ix}`] } }, clock);
  const flush = () => vi.advanceTimersByTimeAsync(0);
  return { detector, rpc, engine, events, signals, hub, attribute, warn, feed, vault, logs, flush, tick: (ms: number) => { clock += ms; }, at: () => clock };
}
const reserves = (e: EngineEvent[]) => e.filter((x): x is Extract<EngineEvent, { type: 'reserve' }> => x.type === 'reserve');

describe('PoolFeed', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('seeds both reserves at resolve: a first notification that is a 50% removal gives S1', async () => {
    const t = setup();
    await t.feed.sync([watch()]);
    expect(reserves(t.events)).toHaveLength(1);
    expect(reserves(t.events)[0]).toMatchObject({ base: 1_000_000, quote: 1_000_000 });
    t.tick(30_000);
    t.vault('b', 11, 500_000n); t.vault('q', 11, 500_000n);
    expect(t.signals.map((s) => s.id)).toContain('S1');
    expect(t.signals.find((s) => s.id === 'S1')!.level).toBe(3);
  });

  it('a reserve ingest that rejects is logged, never an unhandled rejection', async () => {
    const t = setup();
    (t.detector as unknown as { ingest: () => Promise<never> }).ingest = async () => { throw new Error('boom'); };
    const seen: unknown[] = [];
    const on = (e: unknown) => { seen.push(e); };
    process.on('unhandledRejection', on);
    try {
      await t.feed.sync([watch()]);
      await t.flush();
      await t.flush();
    } finally { process.off('unhandledRejection', on); }
    expect(seen).toEqual([]);
    expect(t.warn).toHaveBeenCalledWith({ errName: 'Error' }, 'reserve ingest failed');
  });

  it('a null rejection reason of the ingest does not throw inside the handler (no new unhandled rejection)', async () => {
    const t = setup();
    (t.detector as unknown as { ingest: () => Promise<never> }).ingest = () => Promise.reject(null);
    const seen: unknown[] = [];
    const on = (e: unknown) => { seen.push(e); };
    process.on('unhandledRejection', on);
    try {
      await t.feed.sync([watch()]);
      await t.flush();
      await t.flush();
    } finally { process.off('unhandledRejection', on); }
    expect(seen).toEqual([]);
    expect(t.warn).toHaveBeenCalledWith({ errName: undefined }, 'reserve ingest failed');
  });

  it('re-reads the vaults after a reconnect: a removal during the gap is seen, then the next removal too', async () => {
    const t = setup();
    await t.feed.sync([watch()]);
    t.tick(30_000);
    t.rpc.base = 500_000n; t.rpc.quote = 500_000n; t.rpc.slot = 20; // happened while the socket was down
    t.feed.onReopen('mainnet');
    await t.flush();
    expect(t.signals.map((s) => s.id)).toContain('S1');
    t.signals.length = 0;
    // a stale notification of an older slot is dropped, a newer one continues from the re-read state
    t.vault('b', 15, 900_000n);
    t.vault('b', 21, 250_000n); t.vault('q', 21, 250_000n);
    expect(reserves(t.events).at(-1)).toMatchObject({ base: 250_000, quote: 250_000, slot: 21 });
  });

  it('a retry of the re-read follows a failed one', async () => {
    const t = setup();
    await t.feed.sync([watch()]);
    t.rpc.fail = true; t.feed.onReopen('mainnet'); await t.flush();
    t.rpc.fail = false; t.rpc.base = 400_000n; t.rpc.quote = 400_000n; t.rpc.slot = 30;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reserves(t.events).at(-1)).toMatchObject({ base: 400_000, slot: 30 });
  });

  it('a 40% buy with the base vault first emits one paired event and no S2', async () => {
    const t = setup();
    await t.feed.sync([watch()]);
    t.tick(10_000);
    t.vault('b', 11, 600_000n); // 40% of the base leaves ...
    expect(reserves(t.events)).toHaveLength(1); // ... nothing yet: the quote vault of slot 11 is still to come
    t.vault('q', 11, 1_666_667n);
    expect(reserves(t.events)).toHaveLength(2);
    expect(reserves(t.events)[1]).toMatchObject({ slot: 11, base: 600_000, quote: 1_666_667 });
    expect(t.signals.filter((s) => s.id === 'S2')).toEqual([]);
  });

  it('a lone vault is emitted after the pair delay with the last value of the other; a later slot does not flush an earlier one', async () => {
    const t = setup();
    await t.feed.sync([watch()]);
    t.vault('b', 11, 900_000n);
    await vi.advanceTimersByTimeAsync(PAIR_DELAY_MS);
    expect(reserves(t.events).at(-1)).toMatchObject({ slot: 11, base: 900_000, quote: 1_000_000 });
    const n = reserves(t.events).length;
    t.vault('b', 12, 800_000n);
    t.vault('q', 13, 1_200_000n); // slot 13 arrives: slot 12 still waits for its own pair or the delay
    expect(reserves(t.events)).toHaveLength(n);
    await vi.advanceTimersByTimeAsync(PAIR_DELAY_MS);
    expect(reserves(t.events).at(-1)).toMatchObject({ slot: 13, base: 800_000, quote: 1_200_000 }); // 12 is superseded by 13
  });

  it('b6, b7, q6, q7: each slot goes out whole, no half-updated state, no S2', async () => {
    const t = setup();
    await t.feed.sync([watch()]);
    t.tick(10_000);
    // slot 6: buy, base 1000 -> 800 and quote up; slot 7: another buy, base 800 -> 600 and quote up (constant product, k = 1e12 / 1e6 scale)
    t.vault('b', 16, 800_000n); t.vault('b', 17, 600_000n);
    expect(reserves(t.events)).toHaveLength(1);
    t.vault('q', 16, 1_250_000n);
    expect(reserves(t.events).at(-1)).toMatchObject({ slot: 16, base: 800_000, quote: 1_250_000 });
    t.vault('q', 17, 1_666_667n);
    expect(reserves(t.events).slice(1).map((r) => [r.slot, r.base, r.quote])).toEqual([[16, 800_000, 1_250_000], [17, 600_000, 1_666_667]]);
    expect(t.signals.filter((s) => s.id === 'S2')).toEqual([]);
  });

  it('a transient resolve error is retried with backoff, a layout mismatch is skipped for good', async () => {
    const t = setup();
    t.rpc.fail = true;
    await t.feed.sync([watch()]);
    expect(t.warn).toHaveBeenCalledTimes(1);
    t.rpc.fail = false;
    const calls = t.rpc.calls;
    await t.feed.sync([watch()]); // inside the backoff: no RPC
    expect(t.rpc.calls).toBe(calls);
    t.tick(RESOLVE_BACKOFF.baseMs);
    await t.feed.sync([watch()]);
    expect(reserves(t.events)).toHaveLength(1);

    const u = setup();
    u.rpc.poolBytes = poolData(OTHER); // pool trades another mint
    await u.feed.sync([watch()]);
    const n = u.rpc.calls;
    u.tick(RESOLVE_BACKOFF.maxMs * 2);
    await u.feed.sync([watch()]);
    expect(u.rpc.calls).toBe(n);
    await u.feed.sync([watch({ dex: 'other' })]); // unsupported layout, same pool key: still skipped
    expect(u.rpc.calls).toBe(n);
  });

  describe('attribution trigger', () => {
    const quoteOut = (t: ReturnType<typeof setup>, slot: number, quote: bigint, base = 1_000_000n) => { t.vault('b', slot, base); t.vault('q', slot, quote); };

    it('fires at 5% quote outflow in one slot, not at 4%, at most once per minute', async () => {
      const t = setup();
      await t.feed.sync([watch()]);
      t.tick(1_000); quoteOut(t, 11, 960_000n); // 4%
      expect(t.attribute).not.toHaveBeenCalled();
      t.tick(1_000); quoteOut(t, 12, 900_000n); // 6.25% of 960k
      expect(t.attribute).toHaveBeenCalledTimes(1);
      t.tick(1_000); quoteOut(t, 13, 800_000n); // another big outflow inside the minute
      expect(t.attribute).toHaveBeenCalledTimes(1);
      t.tick(ATTRIBUTION_MIN_INTERVAL_MS); quoteOut(t, 14, 600_000n);
      expect(t.attribute).toHaveBeenCalledTimes(2);
    });

    it('fires when both reserves fall 5% inside 2 minutes in small steps, but not when the steps are 2 minutes apart', async () => {
      const t = setup();
      await t.feed.sync([watch()]);
      t.tick(30_000); quoteOut(t, 11, 980_000n, 980_000n);
      t.tick(30_000); quoteOut(t, 12, 960_000n, 960_000n);
      expect(t.attribute).not.toHaveBeenCalled(); // 4% total
      t.tick(30_000); quoteOut(t, 13, 940_000n, 940_000n);
      expect(t.attribute).toHaveBeenCalledTimes(1);

      const s = setup();
      await s.feed.sync([watch()]);
      for (const [i, v] of [980_000n, 960_000n, 940_000n, 920_000n].entries()) { s.tick(121_000); quoteOut(s, 11 + i, v, v); }
      expect(s.attribute).not.toHaveBeenCalled();
    });

    it('never for a pin pool; the cheap getTransaction path still runs at 0.5%', async () => {
      const t = setup();
      await t.feed.sync([watch({ mode: 'pin' })]);
      t.logs('SIGA', 11, 'Sell'); t.rpc.txs.set('SIGA', tx('S', [1_000_000n, 1_100_000n], [1_000_000n, 990_000n]));
      t.tick(1_000); quoteOut(t, 11, 990_000n, 1_100_000n); // 1% outflow: cheap path only
      await t.flush();
      expect(t.rpc.txCalls).toEqual(['SIGA']);
      t.tick(ATTRIBUTION_MIN_INTERVAL_MS * 2); quoteOut(t, 12, 300_000n, 3_000_000n);
      expect(t.attribute).not.toHaveBeenCalled();
    });

    it('a pin watch of the same pool does not make it a Guard; an auto watch does', async () => {
      const t = setup();
      await t.feed.sync([watch({ mode: 'pin', id: 'p' }), watch({ id: 'a' })]);
      t.tick(1_000); quoteOut(t, 11, 500_000n);
      expect(t.attribute).toHaveBeenCalledTimes(1);
    });
  });

  describe('transactions', () => {
    it('three signatures in one slot get their own amounts, not the slot delta', async () => {
      const t = setup();
      await t.feed.sync([watch()]);
      t.logs('A', 11, 'Sell'); t.logs('B', 11, 'Buy'); t.logs('C', 11, 'Sell');
      t.rpc.txs.set('A', tx('wA', [1_000_000n, 1_100_000n], [1_000_000n, 920_000n]));
      t.rpc.txs.set('B', tx('wB', [1_100_000n, 1_050_000n], [920_000n, 950_000n]));
      t.rpc.txs.set('C', tx('wC', [1_050_000n, 1_075_000n], [950_000n, 930_000n]));
      t.tick(1_000);
      t.vault('b', 11, 1_075_000n); t.vault('q', 11, 930_000n); // slot delta: base +75k, quote -70k
      await t.flush();
      const trades = t.events.filter((e) => e.type === 'trade') as Extract<EngineEvent, { type: 'trade' }>[];
      expect(trades.map((x) => [x.wallet, x.side, x.amount])).toEqual([['wA', 'sell', 0.1], ['wB', 'buy', 0.05], ['wC', 'sell', 0.025]]);
      expect(trades[0]!.usd).toBeCloseTo((80_000 / 1e9) * 100, 9);
    });

    it('a null getTransaction answer is retried once; the signature is only remembered after an ingest, so the other source can still bring it', async () => {
      const seen = new Seen();
      const t = setup({ seen });
      await t.feed.sync([watch()]);
      t.logs('N', 11, 'Sell'); // the node never has it
      t.tick(1_000); t.vault('b', 11, 1_100_000n); t.vault('q', 11, 920_000n);
      await vi.advanceTimersByTimeAsync(TX_RETRY_MS + 10);
      expect(t.rpc.txCalls).toEqual(['N', 'N']);
      expect(seen.has('N')).toBe(false);
      // the retry finds it
      t.logs('M', 11, 'Sell'); t.logs('M2', 11, 'Sell');
      let first = true;
      t.rpc.txs.set('M2', tx('wM', [1_000_000n, 1_100_000n], [1_000_000n, 920_000n]));
      const orig = t.rpc.getTransaction;
      t.rpc.getTransaction = (sig: string) => (sig === 'M' && first ? ((first = false), { send: async () => null }) : orig(sig));
      t.rpc.txs.set('M', tx('wM', [1_000_000n, 1_100_000n], [1_000_000n, 920_000n]));
      t.tick(1_000); t.vault('b', 12, 1_200_000n); t.vault('q', 12, 850_000n);
      await vi.advanceTimersByTimeAsync(TX_RETRY_MS + 10);
      expect(seen.has('M')).toBe(true);
    });

    it('the creator sells 60%, the node has no answer, CoinGecko lists the trade: S3 level 3', async () => {
      const seen = new Seen();
      const t = setup({ seen });
      t.engine.track(OBJECT, { kind: 'pool', cp: true, creator: 'wC', insiders: { wC: 'dev' }, creatorBalance: 1, snapshotAt: 0 });
      await t.feed.sync([watch()]);
      t.logs('CS', 11, 'Sell');
      t.tick(1_000); t.vault('b', 11, 1_100_000n); t.vault('q', 11, 920_000n);
      await vi.advanceTimersByTimeAsync(TX_RETRY_MS + 10);
      expect(t.signals.filter((x) => x.id === 'S3')).toEqual([]);
      const doc = { data: [{ attributes: { kind: 'sell', block_timestamp: new Date(t.at()).toISOString(), tx_from_address: 'wC', from_token_amount: '0.6', volume_in_usd: '5', tx_hash: 'CS' } }] };
      const cg = { get: async (path: string) => ({ data: path.endsWith('/trades') ? doc : { data: [] } }) } as unknown as CgClient;
      await createAttribution(cg, t.detector, seen)({ cluster: 'mainnet', pool: POOL, object: OBJECT });
      expect(t.signals.filter((x) => x.id === 'S3').map((x) => x.level)).toEqual([3]);
    });

    it('block time in the future is clamped to the local clock: the removal still gives S1', async () => {
      const t = setup();
      await t.feed.sync([watch()]);
      t.logs('R', 11, 'RemoveLiquidity');
      t.rpc.txs.set('R', { ...tx('wR', [1_000_000n, 500_000n], [1_000_000n, 500_000n]), blockTime: Math.floor(t.at() / 1000) + 180 });
      t.tick(1_000); t.vault('b', 11, 500_000n); t.vault('q', 11, 500_000n);
      await t.flush();
      const liq = t.events.find((e) => e.type === 'liquidity')!;
      expect(liq.at).toBeLessThanOrEqual(t.at());
      expect(t.signals.map((s) => s.id)).toContain('S1');
    });

    it('one sale from both sources is ingested once, whichever comes first', async () => {
      const cgTrade = { data: [{ attributes: { kind: 'sell', block_timestamp: '2026-12-01T00:00:00Z', tx_from_address: 'wA', from_token_amount: '0.1', volume_in_usd: '5', tx_hash: 'A' } }] };
      const cg = { get: async (path: string) => ({ data: path.endsWith('/trades') ? cgTrade : { data: [] } }) } as unknown as CgClient;
      for (const chainFirst of [true, false]) {
        const seen = new Seen();
        const t = setup({ seen });
        const attr = createAttribution(cg, { ingest: async (e: EngineEvent) => { t.events.push(e); return []; } } as unknown as Detector, seen);
        await t.feed.sync([watch()]);
        const chain = async () => {
          t.logs('A', 11, 'Sell'); t.rpc.txs.set('A', tx('wA', [1_000_000n, 1_100_000n], [1_000_000n, 920_000n]));
          t.tick(1_000); t.vault('b', 11, 1_100_000n); t.vault('q', 11, 920_000n); await t.flush();
        };
        const theirs = () => attr({ cluster: 'mainnet', pool: POOL, object: OBJECT });
        if (chainFirst) { await chain(); await theirs(); } else { await theirs(); await chain(); }
        expect(t.events.filter((e) => e.type === 'trade'), chainFirst ? 'chain first' : 'CoinGecko first').toHaveLength(1);
        if (!chainFirst) expect(t.rpc.txCalls).toEqual([]); // no RPC for a signature the other source has
      }
    });
  });
});

describe('Seen', () => {
  it('is bounded by size and by age', () => {
    let now = 0;
    const s = new Seen(3, 100, () => now);
    for (const k of ['a', 'b', 'c', 'd']) s.add(k);
    expect(s.size).toBe(3);
    expect(s.has('a')).toBe(false);
    expect(s.add('d')).toBe(false);
    now = 101;
    expect(s.add('d')).toBe(true); // aged out, new again
    expect(s.size).toBe(1);
  });
});

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('feed through the real Detector and SignalEngine (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => { tdb = await createTestDb(DB!); });
  afterAll(async () => { await tdb.drop(); });

  it('seed, then a 50% removal: S1 level 3 once; an old CoinGecko trade is dropped without a warning', async () => {
    const db = drizzle(tdb.pg);
    const WALLET = '11111111111111111111111111111112';
    await db.insert(installs).values({ installToken: 'inst', wallet: WALLET });
    await db.insert(devices).values({ installToken: 'inst', fcmToken: 'fcm-1' });
    const [row] = await db.insert(watches).values({ wallet: WALLET, mint: MINT, pool: POOL, dex: 'pumpswap', cluster: 'mainnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1000n }).returning();
    const w = watch({ id: row!.id, wallet: WALLET });
    let clock = 1_800_000_000_000;
    const warn = vi.fn();
    const detector = new Detector({ db, send: async () => {}, now: () => clock, log: { warn } });
    detector.setWatches([w]);
    const rpc = new FakeRpc();
    const feed = new PoolFeed({ detector, hub: { sync: vi.fn() } as unknown as StreamHub, rpc: () => rpc.asRpc, now: () => clock, solUsd: () => 100 });
    await feed.sync([w]);
    clock += 30_000;
    const vault = (kind: 'b' | 'q', amount: bigint) => feed.onNotify('mainnet', `${kind}|${POOL}`, { context: { slot: 11 }, value: { data: [b64(vaultData(kind === 'b' ? MINT : QUOTE, amount)), 'base64'] } }, clock);
    vault('b', 500_000n); vault('q', 500_000n);
    await vi.waitFor(async () => expect(await db.select().from(incidents)).toHaveLength(1));
    const [inc] = await db.select().from(incidents);
    expect(String(inc!.level)).toBe('3');
    expect((inc!.signals as { codes: string[] }).codes).toContain('S1');
    // a CoinGecko trade from an hour ago is outside every window
    await detector.ingest({ type: 'trade', sig: 'old', object: OBJECT, at: clock - 3_600_000, side: 'sell', wallet: 'x', amount: 1 });
    expect(warn.mock.calls.filter(([, m]) => m !== 'auto-exit did not run')).toEqual([]); // no detector is wired to a keeper here: the did-not-run line (raw reason in the log) is expected
    expect(await db.select().from(incidents)).toHaveLength(1);
    feed.stop();
  });
});
