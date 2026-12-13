import { randomBytes } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { votes } from '../db/schema.js';
import { createTestDb } from '../testdb.js';
import { radarSummary } from './radar.js';
import { confirmFlags } from './confirm.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const rnd = () => getAddressDecoder().decode(randomBytes(32));
const HOUR = 3600_000;

describe.skipIf(!DB)('flag confirmation job (Postgres, fake CoinGecko)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  const market = new Map<string, { price: number | null; reserve: number | null }>();
  const urls: string[] = [];
  let onFetch: (() => Promise<void>) | null = null; // runs between the job's read of the votes and its update
  const fetch: CgFetch = async (url) => {
    urls.push(url);
    await onFetch?.();
    const list = decodeURIComponent(url.split('/tokens/multi/')[1]!.split('?')[0]!).split(',');
    const data = list.flatMap((a) => { const m = market.get(a); return m ? [{ attributes: { address: a, price_usd: m.price === null ? null : String(m.price), total_reserve_in_usd: m.reserve === null ? null : String(m.reserve) } }] : []; });
    return { status: 200, headers: { get: () => null }, json: async () => ({ data }) };
  };
  const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
  const run = () => confirmFlags({ db, cg });

  /** One danger vote with baseline price 100 and liquidity 1000, cast `agoMs` ago; the market now shows `now`. */
  async function flag(now: { price: number | null; reserve: number | null }, o: { label?: string; sgt?: string; agoMs?: number; base?: boolean } = {}) {
    const mint = rnd(), sgt = o.sgt ?? rnd();
    market.set(mint, now);
    await db.insert(votes).values({
      sgtMint: sgt, mint, label: o.label ?? 'danger', wallet: rnd(), updatedAt: new Date(Date.now() - (o.agoMs ?? HOUR)),
      ...(o.base === false ? {} : { priceAtVote: '100', liquidityAtVote: 1000 }),
    });
    return { mint, sgt };
  }
  const confirmed = async (f: { mint: string; sgt: string }) =>
    (await tdb.pg`select confirmed_at from votes where mint = ${f.mint} and sgt_mint = ${f.sgt}`)[0]!.confirmed_at !== null;

  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await tdb.drop(); });

  it('liquidity loss: 29% does not confirm, 30% does', async () => {
    const a = await flag({ price: 100, reserve: 710 }), b = await flag({ price: 100, reserve: 700 });
    await run();
    expect(await confirmed(a)).toBe(false);
    expect(await confirmed(b)).toBe(true);
  });

  it('constant-product drops of 50%, 60% and 69% (reserve follows sqrt(price), nothing pulled) do not confirm', async () => {
    const fs = [];
    for (const d of [0.5, 0.6, 0.69]) fs.push(await flag({ price: 100 * (1 - d), reserve: 1000 * Math.sqrt(1 - d) }));
    await run();
    for (const f of fs) expect(await confirmed(f)).toBe(false);
  });

  it('30% pulled together with a 40% price drop confirms; 29% pulled with it does not', async () => {
    const k = Math.sqrt(0.6) * 1000; // the reserve a 40% price drop alone leaves
    const a = await flag({ price: 60, reserve: k * 0.7 - 1 }), b = await flag({ price: 60, reserve: k * 0.71 });
    await run();
    expect(await confirmed(a)).toBe(true);
    expect(await confirmed(b)).toBe(false);
  });

  it('price fall: 69% does not confirm, 70% does', async () => {
    const a = await flag({ price: 31, reserve: 1000 }), b = await flag({ price: 30, reserve: 1000 });
    await run();
    expect(await confirmed(a)).toBe(false);
    expect(await confirmed(b)).toBe(true);
  });

  it('a vote older than 24 h is no longer evaluated; one just inside the window is', async () => {
    const old = await flag({ price: 1, reserve: 1 }, { agoMs: 25 * HOUR }), recent = await flag({ price: 1, reserve: 1 }, { agoMs: 23 * HOUR });
    await run();
    expect(await confirmed(old)).toBe(false);
    expect(await confirmed(recent)).toBe(true);
  });

  it('only danger votes of real SGTs count (safe, clone, unweighted and dev keys are ignored)', async () => {
    const rug = { price: 1, reserve: 1 };
    const others = [await flag(rug, { label: 'safe' }), await flag(rug, { label: 'clone' }), await flag(rug, { sgt: `unweighted:${rnd()}` }), await flag(rug, { sgt: `dev:${rnd()}` })];
    urls.length = 0;
    await run();
    for (const f of others) expect(await confirmed(f)).toBe(false);
    expect(urls.every((u) => !others.some((f) => u.includes(f.mint)))).toBe(true);
  });

  it('without a stored baseline the first reading becomes the baseline; a later drop then confirms', async () => {
    const f = await flag({ price: 50, reserve: 500 }, { base: false });
    await run();
    expect(await confirmed(f)).toBe(false);
    expect(Number((await tdb.pg`select price_at_vote from votes where mint = ${f.mint}`)[0]!.price_at_vote)).toBe(50);
    market.set(f.mint, { price: 14, reserve: 500 });
    await run();
    expect(await confirmed(f)).toBe(true);
  });

  /** Gives the vote a sub-millisecond part, as the vote route's database `now()` does (a JavaScript Date cannot hold it). */
  const withMicros = async (f: { mint: string; sgt: string }) => {
    await tdb.pg`update votes set updated_at = date_trunc('milliseconds', updated_at) + interval '457 microseconds' where mint = ${f.mint} and sgt_mint = ${f.sgt}`;
    const [r] = await tdb.pg`select (extract(microseconds from updated_at)::bigint % 1000) as us from votes where mint = ${f.mint} and sgt_mint = ${f.sgt}`;
    expect(Number(r!.us)).toBeGreaterThan(0); // the test cannot pass by luck
  };

  it('a vote with microseconds in updated_at is confirmed and counted once', async () => {
    const f = await flag({ price: 10, reserve: 1000 });
    await withMicros(f);
    expect(await run()).toMatchObject({ confirmed: 1 });
    expect(await confirmed(f)).toBe(true);
  });

  it('the baseline of a vote with microseconds is written', async () => {
    const f = await flag({ price: 50, reserve: 500 }, { base: false });
    await withMicros(f);
    await run();
    expect(Number((await tdb.pg`select price_at_vote from votes where mint = ${f.mint}`)[0]!.price_at_vote)).toBe(50);
  });

  it('a re-vote between the read and the update: the row is not confirmed and the count is 0', async () => {
    const f = await flag({ price: 10, reserve: 1000 });
    await withMicros(f);
    onFetch = async () => { onFetch = null; await tdb.pg`update votes set updated_at = updated_at + interval '1 microsecond' where mint = ${f.mint} and sgt_mint = ${f.sgt}`; };
    expect(await run()).toMatchObject({ confirmed: 0 });
    expect(await confirmed(f)).toBe(false);
  });

  it('a token CoinGecko does not know, or a missing price, confirms nothing', async () => {
    const unknown = await flag({ price: 1, reserve: 1 });
    market.delete(unknown.mint);
    const noData = await flag({ price: null, reserve: null });
    await run();
    expect(await confirmed(unknown)).toBe(false);
    expect(await confirmed(noData)).toBe(false);
  });

  it('a confirmed flag shows in savingFlagIds and savingFlags of the radar summary, and is not read again', async () => {
    const f = await flag({ price: 10, reserve: 1000 });
    expect((await run()).confirmed).toBeGreaterThanOrEqual(1);
    const s = await radarSummary(db, f.mint);
    const row = (await tdb.pg`select id from votes where mint = ${f.mint}`)[0]!;
    expect(s.savingFlags).toBe(1);
    expect(s.savingFlagIds).toEqual([{ id: row.id, confirmedAt: expect.any(String) }]);
    urls.length = 0;
    await run();
    expect(urls.some((u) => u.includes(f.mint))).toBe(false);
  });
});

describe.skipIf(!DB)('confirmation pass cost (CoinGecko calls)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  let calls = 0;
  const fetch: CgFetch = async () => { calls++; return { status: 200, headers: { get: () => null }, json: async () => ({ data: [] }) }; };
  const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await tdb.drop(); });

  const add = (n: number) => db.insert(votes).values(Array.from({ length: n }, () => ({ sgtMint: rnd(), mint: rnd(), label: 'danger', wallet: rnd(), priceAtVote: '1', liquidityAtVote: 1 })));
  const pass = async () => { calls = 0; await confirmFlags({ db, cg }); return calls; };

  it('costs 1, 1 and 2 calls for 1, 10 and 100 open flags, and never more than 3 for any number', async () => {
    await add(1);
    expect(await pass()).toBe(1);
    await add(9);
    expect(await pass()).toBe(1);
    await add(90);
    expect(await pass()).toBe(2);
    await add(100);
    expect(await pass()).toBe(3); // 200 tokens: capped at CONFIRM_MAX_MINTS = 120 = 3 calls of 50
  });
});

describe.skipIf(!DB)('confirmation pass cap: newest flags first', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  const seen: string[] = [];
  const fetch: CgFetch = async (url) => {
    const list = decodeURIComponent(url.split('/tokens/multi/')[1]!).split(',');
    seen.push(...list);
    return { status: 200, headers: { get: () => null }, json: async () => ({ data: list.map((a) => ({ attributes: { address: a, price_usd: '1', total_reserve_in_usd: '1' } })) }) };
  };
  const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await tdb.drop(); });

  it('with 150 open tokens a pass reads the 120 newest, logs once, and a fresh flag is never starved', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({ sgtMint: rnd(), mint: rnd(), label: 'danger', wallet: rnd(), priceAtVote: '1', liquidityAtVote: 1, updatedAt: new Date(Date.now() - (i + 1) * 60_000) }));
    await db.insert(votes).values(rows);
    const warns: string[] = [];
    const r = await confirmFlags({ db, cg, log: { warn: (_o, m) => warns.push(m) } });
    expect(r.open).toBe(120);
    expect(new Set(seen)).toEqual(new Set(rows.slice(0, 120).map((x) => x.mint)));
    expect(warns).toHaveLength(1);
    seen.length = 0;
    const fresh = rnd();
    await db.insert(votes).values({ sgtMint: rnd(), mint: fresh, label: 'danger', wallet: rnd(), priceAtVote: '1', liquidityAtVote: 1 });
    await confirmFlags({ db, cg });
    expect(seen).toContain(fresh);
  });
});
