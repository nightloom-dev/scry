import { WSOL_MINT } from '@scry/shared';
import { drizzle } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CgError, type CgClient } from '../cg/client.js';
import { insiderSets } from '../db/schema.js';
import { objectKey, type Detector, type WatchRow } from '../detector/detector.js';
import { POLL_BATCH, STABLE_MINTS, MAJOR_MINTS } from '../detector/detector.config.js';
import { createTestDb } from '../testdb.js';
import { Seen } from './seen.js';
import { parseHolders, parseTraders } from '../detector/cgshapes.js';
import { createAttribution, createPricePoller, insiderTargets, loadInsiderSets, refreshInsiderSet } from './cgjobs.js';
import { REFUSED_LOG_MS, SOL_PRICE_MS } from './feed.config.js';

const mint = (i: number) => `M${String(i).padStart(10, '0')}`;
const w = (m: string, mode: WatchRow['mode'], pool: string | null = 'P'): WatchRow => ({ id: m + mode, wallet: 'W', mint: m, pool, cluster: 'mainnet', dex: 'pumpswap', mode, sensitivity: 'normal', status: 'ARMED', protectedAmount: 1n, symbol: null, drill: false });
const fakeDetector = (rows: WatchRow[]) => ({
  objects: () => [...new Set(rows.map((r) => objectKey(r.cluster, r.mint)))],
  watchesOf: (o: string) => rows.filter((r) => objectKey(r.cluster, r.mint) === o),
  ingest: vi.fn(async () => []), setInsiderData: vi.fn(),
}) as unknown as Detector & { setInsiderData: ReturnType<typeof vi.fn> };

describe('price poll', () => {
  const setup = (mints: string[], needSol: boolean) => {
    const paths: string[] = [];
    let now = 0;
    const cg = { get: async (path: string) => { paths.push(path); return { data: { data: { attributes: { token_prices: { [WSOL_MINT]: '150' } } } } }; } } as unknown as CgClient;
    const poll = createPricePoller({ cg, detector: fakeDetector([]), mints: () => mints, needSol: () => needSol, now: () => now });
    const addrs = () => paths.map((p) => p.split('/').pop()!.split(',').length);
    return { poll, addrs, paths, advance: (ms: number) => { now += ms; } };
  };

  it('99 tokens and wSOL share one call of 100 addresses', async () => {
    const t = setup(Array.from({ length: 99 }, (_, i) => mint(i)), true);
    expect(await t.poll()).toBe(150);
    expect(t.addrs()).toEqual([100]);
  });
  it('100 tokens: no call above 100 addresses; wSOL has its own call, and not on every poll', async () => {
    const t = setup(Array.from({ length: POLL_BATCH }, (_, i) => mint(i)), true);
    await t.poll();
    expect(t.addrs()).toEqual([100, 1]);
    t.advance(30_000); await t.poll();
    expect(t.addrs()).toEqual([100, 1, 100]);
    t.advance(SOL_PRICE_MS); await t.poll();
    expect(t.addrs()).toEqual([100, 1, 100, 100, 1]);
  });
  it('no tokens and no Guard: no call', async () => {
    const t = setup([], false);
    await t.poll();
    expect(t.paths).toEqual([]);
  });
});

describe('CoinGecko trades', () => {
  it('a trade without tx_hash is skipped (one debug line); one with the hash is ingested', async () => {
    const trade = (hash?: string) => ({ attributes: { kind: 'sell', block_timestamp: '2026-12-01T00:00:00Z', tx_from_address: 'w', from_token_amount: '1', volume_in_usd: '1', ...(hash ? { tx_hash: hash } : {}) } });
    const cg = { get: async (path: string) => ({ data: path.endsWith('/trades') ? { data: [trade(), trade(), trade('H')] } : { data: [] } }) } as unknown as CgClient;
    const d = fakeDetector([]); const debug = vi.fn();
    await createAttribution(cg, d, new Seen(), () => 0, { debug })({ cluster: 'mainnet', pool: 'P', object: 'mainnet:M' });
    expect((d.ingest as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as { sig: string }).sig)).toEqual(['H']);
    expect(debug).toHaveBeenCalledTimes(1);
  });
});

describe('insider set job', () => {
  it('only Guards of pool tokens: never pins, call-only, stablecoins or majors', () => {
    const d = fakeDetector([w('G1', 'auto'), w('G1', 'pin'), w('PIN', 'pin'), w('CO', 'call_only'), w(STABLE_MINTS[0]!, 'auto'), w(MAJOR_MINTS[0]!, 'auto'), w('G2', 'auto', null)]);
    expect(insiderTargets(d).map((t) => t.mint)).toEqual(['G1', 'G2']);
  });

  it('a governor refusal keeps the old set and is logged once per token per hour', async () => {
    const cg = { get: async () => { throw new CgError('budget', 'denied'); } } as unknown as CgClient;
    const warn = vi.fn(); const refused = new Map<string, number>();
    let now = 0;
    const run = (mint: string) => refreshInsiderSet({ cg, db: {} as never, detector: fakeDetector([]), mint, pool: 'P', refused, log: { warn }, now: () => new Date(now) });
    await run('A'); await run('A'); await run('B');
    expect(warn).toHaveBeenCalledTimes(2);
    now = REFUSED_LOG_MS; await run('A');
    expect(warn).toHaveBeenCalledTimes(3);
  });
});

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('restart (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => { tdb = await createTestDb(DB!); });
  afterAll(async () => { await tdb.drop(); });

  it('refresh writes the creator, top holders and supply; a new detector gets them back without any CoinGecko call', async () => {
    const db = drizzle(tdb.pg);
    const docs: Record<string, unknown> = {
      '/info': { data: { attributes: { developer_address: 'dev1', normalized_total_supply: '1000' } } },
      '/top_holders': { data: { attributes: { holders: [{ address: 'dev1', amount: 50 }, { address: 'h1', amount: 20 }] } } },
    };
    const cg = { get: async (path: string) => ({ data: docs[path.slice(path.lastIndexOf('/'))] ?? { data: [] } }) } as unknown as CgClient;
    await refreshInsiderSet({ cg, db, detector: fakeDetector([]), mint: 'T1', pool: null, now: () => new Date(5000) });
    await db.insert(insiderSets).values({ mint: 'T2', addresses: { dev2: 'dev' } }); // written before `meta` existed
    const d = fakeDetector([]); // "restart": a fresh detector, no cg object at all
    await loadInsiderSets(db, d, ['T1', 'T2']);
    expect(d.setInsiderData).toHaveBeenCalledWith('mainnet:T1', { insiders: { dev1: 'dev', h1: 'holder' }, creator: 'dev1', creatorBalance: 50, topHolders: { dev1: 50, h1: 20 }, supply: 1000, snapshotAt: 5000 });
    expect(d.setInsiderData).toHaveBeenCalledWith('mainnet:T2', { insiders: { dev2: 'dev' }, creator: 'dev2', creatorBalance: undefined, topHolders: undefined, supply: undefined, snapshotAt: undefined });
  });
});

describe('live answer shapes (S4)', () => {
  it('supply comes from the top_holders amount and percentage, in the units of the trader balances', async () => {
    const holders = { data: { attributes: { holders: [
      { address: 'LP1', label: 'LP', amount: '600000000.5', percentage: '60.0000', value: '1' },
      { address: 'h2', label: null, amount: '16000000', percentage: '1.6001', value: '1' },
    ] } } };
    const traders = { data: { attributes: { traders: [{ address: 'big', realized_pnl_usd: '5', token_balance: '120000000' }, { address: 'small', realized_pnl_usd: '5', token_balance: '1000' }] } } };
    expect(parseHolders(holders)[0]).toMatchObject({ amount: 600000000.5, pct: 60 });
    expect(parseTraders(traders)[0]!.balance).toBe(120000000);
    const d = fakeDetector([]);
    const cg = { get: async (path: string) => ({ data: path.endsWith('/top_holders') ? holders : path.endsWith('/top_traders') ? traders : { data: { attributes: { decimals: 6 } } } }) } as unknown as CgClient;
    const db = { insert: () => ({ values: () => ({ onConflictDoUpdate: async () => {} }) }) } as never;
    await refreshInsiderSet({ cg, db, detector: d, mint: 'T9', pool: null, now: () => new Date(1) });
    const set = d.setInsiderData.mock.calls[0]![1] as { supply: number; insiders: Record<string, string> };
    expect(Math.round(set.supply)).toBe(1000000001); // 600000000.5 / 0.6
    expect(set.insiders.big).toBe('trader'); // 12% of supply >= the big-balance share
    expect(set.insiders.small).toBeUndefined();
  });
});

describe('liquidity_events 400 (DEX not tracked)', () => {
  it('is asked once per pool, never logged, and the other sources still ingest', async () => {
    const calls: string[] = [];
    const cg = { get: async (path: string) => { calls.push(path); if (path.endsWith('/liquidity_events')) throw new CgError('http', 'coingecko 400', 400); return { data: { data: [] } }; } } as unknown as CgClient;
    const debug = vi.fn(), warn = vi.fn();
    const attr = createAttribution(cg, fakeDetector([]), new Seen(), () => 0, { debug });
    await attr({ cluster: 'mainnet', pool: 'PUMP1', object: 'mainnet:M' });
    await attr({ cluster: 'mainnet', pool: 'PUMP1', object: 'mainnet:M' });
    const db = { insert: () => ({ values: () => ({ onConflictDoUpdate: async () => {} }) }) } as never;
    await refreshInsiderSet({ cg, db, detector: fakeDetector([]), mint: 'T8', pool: 'PUMP1', log: { warn } });
    expect(calls.filter((c) => c.endsWith('/liquidity_events'))).toHaveLength(1);
    expect(calls.filter((c) => c.endsWith('/trades'))).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
  });
  it('a 500 is not remembered', async () => {
    let n = 0;
    const cg = { get: async (path: string) => { if (path.endsWith('/liquidity_events')) { n++; throw new CgError('http', 'x', 500); } return { data: { data: [] } }; } } as unknown as CgClient;
    const attr = createAttribution(cg, fakeDetector([]), new Seen(), () => 0);
    await attr({ cluster: 'mainnet', pool: 'FLAKY', object: 'mainnet:M' });
    await attr({ cluster: 'mainnet', pool: 'FLAKY', object: 'mainnet:M' });
    expect(n).toBe(2);
  });
});
