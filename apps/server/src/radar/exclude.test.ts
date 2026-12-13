// SPEC 9.2: one exclusion rule for every reader of votes: confirmation, tips (the summary is covered in xray/crowd.test.ts).
import { randomBytes } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { insiderSets, votes } from '../db/schema.js';
import { confirmTip } from '../skr/skr.js';
import { createTestDb } from '../testdb.js';
import { insiderRow } from '../xray/testkit.js';
import { confirmFlags } from './confirm.js';
import { excludedVoters } from './exclude.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const rnd = () => getAddressDecoder().decode(randomBytes(32));
const SKR = { mint: rnd(), cluster: 'mainnet' as const };

describe.skipIf(!DB)('excluded voters (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  const cache = new Map<string, string>();
  const fetch: CgFetch = async (url) => {
    const list = decodeURIComponent(url.split('/tokens/multi/')[1]!.split('?')[0]!).split(',');
    return { status: 200, headers: { get: () => null }, json: async () => ({ data: list.map((a) => ({ attributes: { address: a, price_usd: '10', total_reserve_in_usd: '100' } })) }) };
  };
  const cg = new CgClient({ apiKey: 'k', cache: { get: async (k) => cache.get(k) ?? null, set: async (k, v) => { cache.set(k, v); } }, governor: new CreditGovernor(100_000), fetch, sleep: async () => {} });
  /** A danger vote with baseline price 100 (the market now shows 10: a confirmed fall), by `wallet` on `mint`. */
  const flag = async (mint: string, wallet: string) => {
    const id = rnd();
    await db.insert(votes).values({ sgtMint: id, mint, label: 'danger', wallet, priceAtVote: '100', liquidityAtVote: 1000, updatedAt: new Date(Date.now() - 3600_000) });
    return id;
  };
  const confirmedAt = async (sgt: string) => (await tdb.pg`select confirmed_at from votes where sgt_mint = ${sgt}`)[0]!.confirmed_at;
  const flagId = async (sgt: string) => (await tdb.pg`select id from votes where sgt_mint = ${sgt}`)[0]!.id as string;
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await tdb.drop(); });

  it('excludedVoters: the insider set (object and array shapes) plus meta.creator; nobody when there is no set', async () => {
    const m = rnd(), a = rnd(), b = rnd();
    expect(await excludedVoters(db, m)).toEqual([]);
    await db.insert(insiderSets).values(insiderRow(m, b, [a])); // the row as the worker writes it: { address: role } plus meta.creator
    expect((await excludedVoters(db, m)).sort()).toEqual([a, b].sort());
    const m2 = rnd();
    await db.insert(insiderSets).values({ mint: m2, addresses: [a] }); // an array of addresses is read too
    expect(await excludedVoters(db, m2)).toEqual([a]);
    const m3 = rnd();
    await db.insert(insiderSets).values({ mint: m3, addresses: {}, meta: { creator: b } }); // meta.creator alone
    expect(await excludedVoters(db, m3)).toEqual([b]);
  });

  it('confirmFlags never confirms the flag of the creator or of an insider; a normal voter is unaffected', async () => {
    const m = rnd(), creator = rnd(), insider = rnd(), normal = rnd();
    await db.insert(insiderSets).values(insiderRow(m, creator, [insider]));
    const [fc, fi, fn] = [await flag(m, creator), await flag(m, insider), await flag(m, normal)];
    await confirmFlags({ db, cg });
    expect([await confirmedAt(fc), await confirmedAt(fi)]).toEqual([null, null]);
    expect(await confirmedAt(fn)).not.toBeNull();
  });

  it('confirmTip refuses the flag of the creator or of an insider with flag_not_found; the flag of a normal voter goes on (to the chain check)', async () => {
    const m = rnd(), creator = rnd(), insider = rnd(), normal = rnd(), tipper = rnd();
    await db.insert(insiderSets).values(insiderRow(m, creator, [insider]));
    const ids = [await flagId(await flag(m, creator)), await flagId(await flag(m, insider)), await flagId(await flag(m, normal))];
    const reached = new Error('reached the chain check');
    const rpc = { getAccountInfo: () => { throw reached; } } as never;
    const tip = (id: string) => confirmTip({ db, rpc, cfg: SKR }, tipper, 'sig', id);
    expect(await tip(ids[0]!)).toMatchObject({ status: 404, code: 'flag_not_found' });
    expect(await tip(ids[1]!)).toMatchObject({ status: 404, code: 'flag_not_found' });
    await expect(tip(ids[2]!)).rejects.toBe(reached);
  });
});
