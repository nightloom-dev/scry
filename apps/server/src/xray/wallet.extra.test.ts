// Wallet X-Ray, ADR-0024 fields (scry-9t0.60): recent trades, 30-day PnL, funded-by, rug links, past calls, viewer, verdict. Postgres for the SCRY side.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { incidents, insiderSets, walletCalls, watches } from '../db/schema.js';
import { createTestDb } from '../testdb.js';
import { MINT, NOW, OTHER, TOKEN, WALLET, addr, ago, fake, insiderRow, type Table, memRedis } from './testkit.js';
import { inputsComplete, pnl30d, walletVerdict, type VerdictIn } from './wallet.extra.js';
import type { SwapRow } from './wallet.parse.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const re = (s: string) => new RegExp(s);
const H = 3600, D = 86_400;
const SOL = addr(3), VIEWER = addr(7), MINT2 = addr(1), CREATOR = addr(9), RUGGER = addr(8);
const pnlDoc = { data: { attributes: { total_realized_pnl_usd: '10', total_unrealized_pnl_usd: '1', token_stats: [{ token_address: MINT2, symbol: 'AAA', realized_pnl_usd: '5', total_buy_token_amount: '200', total_sell_count: 1 }] } } };
const bal = (rows: Array<[string, string]>) => ({ data: { attributes: { balances: rows.map(([address, symbol]) => ({ address, symbol, balance: '5', value_usd: '4' })) } } });
const meta = (more: boolean) => ({ meta: { next_cursor: more ? 'next' : null } });
/** A swap of `mint` against SOL: `sell` gives the token, `buy` gives SOL. */
type Sw = { kind: 'buy' | 'sell'; secAgo: number; qty: number; usd: number; mint?: string; hash?: string; sol?: number };
const swaps = (rows: Sw[], more = false) => ({ data: rows.map((r, i) => ({ attributes: {
  tx_hash: r.hash ?? `h${i}`, block_timestamp: ago(r.secAgo), volume_in_usd: String(r.usd),
  from_token_address: r.kind === 'sell' ? (r.mint ?? MINT2) : SOL, to_token_address: r.kind === 'buy' ? (r.mint ?? MINT2) : SOL,
  from_token_amount: String(r.kind === 'sell' ? r.qty : (r.sol ?? 1)), to_token_amount: String(r.kind === 'buy' ? r.qty : (r.sol ?? 1)) } })), ...meta(more) });
type Tf = { hash: string; secAgo: number; from?: string; to?: string; dir?: 'in' | 'out'; mint?: string };
const xfers = (rows: Tf[], more = false) => ({ data: rows.map((r) => ({ attributes: {
  tx_hash: r.hash, block_timestamp: ago(r.secAgo), direction: r.dir ?? 'in', token_address: r.mint ?? SOL, amount: '2',
  from_address: r.from ?? (r.dir === 'out' ? WALLET : OTHER), to_address: r.to ?? (r.dir === 'out' ? OTHER : WALLET) } })), ...meta(more) });
// token-filtered docs for the existing free-token and alignment checks
const tokenTrades = { data: [{ attributes: { tx_hash: 'tb', block_timestamp: ago(30 * H), to_token_address: MINT, from_token_address: SOL, to_token_amount: '10000000', from_token_amount: '1' } },
  { attributes: { tx_hash: 'ts', block_timestamp: ago(2 * H), from_token_address: MINT, to_token_address: SOL, from_token_amount: '8000000', to_token_amount: '1' } }] };
const market = { data: { attributes: { normalized_total_supply: '1000000000' } } };

/** Table of the route: first match wins, so the specific patterns of one test come before `base`. */
const base = (over: Table = []): Table => [...over,
  [re(`/onchain/wallets/${VIEWER}/balances`), bal([[MINT, 'GIGA'], [MINT2, 'AAA'], [SOL, 'SOL']])],
  [re('/onchain/wallets/.+/pnl'), pnlDoc], [re('/onchain/wallets/.+/balances'), bal([[MINT, 'GIGA'], [MINT2, 'AAA'], [SOL, 'SOL']])],
  [re('/transfers\\?.*token='), xfers([])], [re('/transfers'), xfers([])], [re('/trades\\?.*token='), tokenTrades], [re('/trades'), swaps([])],
  [new RegExp(`/tokens/${MINT}\\?`), market]];

describe.skipIf(!DB)('wallet X-Ray: ADR-0024 fields', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase, app: FastifyInstance, urls: string[];
  const build = (table: Table) => {
    const f = fake(table);
    urls = f.urls;
    const fetch: CgFetch = f.fetch;
    const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(100_000), fetch, sleep: async () => {}, now: () => NOW });
    const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: jwt, db, redis: memRedis() as unknown as Redis, domain: 'd', uri: 'u', prefix: `t${randomBytes(3).toString('hex')}:` } as unknown as AuthDeps;
    app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, xray: { now: () => NOW } });
  };
  const get = async (qs = '', table: Table = base()) => {
    build(table);
    const r = await app.inject({ method: 'GET', url: `/v1/xray/wallet/${WALLET}${qs}`, headers: { 'x-install-token': TOKEN } });
    expect(r.statusCode).toBe(200);
    return routes.xrayWallet.response.parse(r.json());
  };
  const tokenQs = `?token=${MINT}&postTs=${ago(10 * H)}`;
  const seedRug = async (mint: string, creator: string, level: string) => {
    await db.insert(insiderSets).values(insiderRow(mint, creator, []));
    const [w] = await db.insert(watches).values({ wallet: 'w', mint, dex: 'pumpswap', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED' }).returning({ id: watches.id });
    await db.insert(incidents).values({ watchId: w!.id, level, signals: {}, headline: {}, callStatus: 'none' });
  };

  beforeAll(async () => { tdb = await createTestDb(DB!, { max: 8 }); db = drizzle(tdb.pg); });
  afterAll(async () => { await app?.close(); await tdb.drop(); });
  beforeEach(async () => { await tdb.pg`delete from wallet_calls`; await tdb.pg`delete from incidents`; await tdb.pg`delete from watches`; await tdb.pg`delete from insider_sets`; });

  it('every ADR-0024 field is present and the answer passes the schema', async () => {
    await seedRug(MINT2, OTHER, '3');
    const b = await get(`${tokenQs}&viewer=${VIEWER}`, base([[re('/trades\\?(?!.*token=)'), swaps([{ kind: 'buy', secAgo: 3 * D, qty: 10, usd: 10 }])], [re('/transfers'), xfers([{ hash: 'f', secAgo: 20 * D }])]]));
    for (const k of ['verdict', 'pnl30d', 'fundedBy', 'rugDeployerTransfers', 'pastCalls', 'viewer', 'recentTrades']) expect(b, k).toHaveProperty(k);
    expect(b.pastCalls).toEqual({ total: 1, stillHeld: 1 });
    expect(b.rugDeployerTransfers).toBe(1);
    expect(b.fundedBy).toMatchObject({ address: OTHER, kind: 'deployer', label: null });
    expect(b.viewer).toEqual({ sharedTokens: expect.any(Array), heldCalls: 1 });
  });

  it('recentTrades: the 10 newest, newest first, with the symbol known from the pnl document', async () => {
    const rows: Sw[] = Array.from({ length: 12 }, (_, i) => ({ kind: i % 2 ? 'sell' : 'buy', secAgo: (i + 1) * 100, qty: 1, usd: i + 1, hash: `t${i}`, sol: 0.5 }));
    const b = await get('', base([[re('/trades'), swaps([...rows].reverse())]]));
    expect(b.recentTrades).toHaveLength(10);
    expect(b.recentTrades!.map((t) => t.txHash)).toEqual(Array.from({ length: 10 }, (_, i) => `t${i}`));
    expect(b.recentTrades![0]).toMatchObject({ side: 'buy', mint: MINT2, symbol: 'AAA', amountSol: 0.5, valueUsd: 1, trader: WALLET, at: ago(100) });
    expect(b.recentTrades![1]!.side).toBe('sell');
  });

  it('pnl30d: average-cost realized PnL, cumulative series, win rate; null when the history is cut or a cost basis is outside it', async () => {
    const hist: Sw[] = [{ kind: 'buy', secAgo: 20 * D, qty: 100, usd: 100 }, { kind: 'buy', secAgo: 19 * D, qty: 100, usd: 300 }, { kind: 'sell', secAgo: 18 * D, qty: 100, usd: 350 }, { kind: 'sell', secAgo: 17 * D, qty: 100, usd: 150 }];
    const b = await get('', base([[re('/trades'), swaps(hist)]]));
    expect(b.pnl30d).toEqual({ realizedUsd: 100, series: [[NOW - 18 * D * 1000, 150], [NOW - 17 * D * 1000, 100]], trades: 4, winRate: 0.5 });
    expect((await get('', base([[re('/trades'), swaps(hist, true)]]))).pnl30d).toBeNull(); // a next page exists: the 30 days are cut
    expect((await get('', base([[re('/trades'), swaps(hist.slice(2))]]))).pnl30d).toBeNull(); // sells of what was bought before the window
    expect((await get('', base([[re('/trades'), swaps([])]]))).pnl30d).toEqual({ realizedUsd: 0, series: [], trades: 0, winRate: null });
  });

  it('pnl30d: the series has at most 60 points and ends at the total', () => {
    const rows: SwapRow[] = [{ hash: 'b', at: 1_000, fromMint: SOL, toMint: MINT2, fromAmount: 1, toAmount: 1000, usd: 1000 },
      ...Array.from({ length: 100 }, (_, i): SwapRow => ({ hash: `s${i}`, at: 2_000 + i, fromMint: MINT2, toMint: SOL, fromAmount: 10, toAmount: 1, usd: 11 }))];
    const r = pnl30d(rows, true, new Map([[MINT2, 1000]]))!;
    expect(r.series).toHaveLength(60);
    expect(r.series.at(-1)![1]).toBe(r.realizedUsd);
    expect(r.realizedUsd).toBe(100);
  });

  it('pnl30d: a rebuy after a sell stays inside the window; null only when the document bought more than the whole window', () => {
    const row = (hash: string, at: number, buy: boolean, usd: number): SwapRow => (buy ? { hash, at, fromMint: SOL, toMint: MINT2, fromAmount: 1, toAmount: 100, usd } : { hash, at, fromMint: MINT2, toMint: SOL, fromAmount: 100, toAmount: 1, usd });
    const rows = [row('a', 1_000, true, 100), row('b', 2_000, false, 150), row('c', 3_000, true, 200), row('d', 4_000, false, 180)];
    expect(pnl30d(rows, true, new Map([[MINT2, 200]]))).toMatchObject({ realizedUsd: 30, trades: 4, winRate: 0.5 }); // +50, then -20
    expect(pnl30d(rows, true, new Map([[MINT2, 300]]))).toBeNull(); // 100 more were bought before the window
  });

  it('rugDeployerTransfers counts only transfers with creators of level-3 mints; 0 when none; null when the transfers cannot be read', async () => {
    await seedRug(MINT, RUGGER, '3');
    await seedRug(MINT2, CREATOR, '2'); // an incident that stayed below level 3
    const t = [{ hash: 'a', secAgo: 5 * D, from: RUGGER }, { hash: 'b', secAgo: 4 * D, dir: 'out' as const, to: RUGGER }, { hash: 'c', secAgo: 3 * D, from: CREATOR }, { hash: 'd', secAgo: 2 * D, from: addr(5) }];
    expect((await get('', base([[re('/transfers'), xfers(t)]]))).rugDeployerTransfers).toBe(2);
    expect((await get('', base([[re('/transfers'), xfers([t[2]!, t[3]!])]]))).rugDeployerTransfers).toBe(0);
    expect((await get('', base([[re('/transfers'), 500]]))).rugDeployerTransfers).toBeNull();
  });

  it('fundedBy: only when the visible activity starts with the incoming SOL transfer; deployer when the sender created a token', async () => {
    const start = [{ hash: 'new', secAgo: D, from: addr(5) }, { hash: 'old', secAgo: 9 * D, from: addr(6) }];
    const t = (rows: Tf[]) => base([[re('/transfers'), xfers(rows)]]);
    expect((await get('', t(start))).fundedBy).toEqual({ address: addr(6), kind: 'unknown', label: null, at: ago(9 * D) });
    await db.insert(insiderSets).values(insiderRow(MINT, addr(6), [])); // no incident: a deployer, not a rug
    const b = await get('', t(start));
    expect(b.fundedBy).toMatchObject({ address: addr(6), kind: 'deployer' });
    expect(b.rugDeployerTransfers).toBe(0);
    const out = { hash: 'out', secAgo: 25 * D, dir: 'out' as const, to: addr(5) };
    expect((await get('', t([...start, out]))).fundedBy).toBeUndefined(); // the page starts with an outgoing transfer
    expect((await get('', t([...start, { hash: 'usdc', secAgo: 20 * D, from: addr(5), mint: addr(4) }]))).fundedBy).toBeUndefined(); // starts with another token
    expect((await get('', base([[re('/transfers'), xfers(start)], [re('/trades'), swaps([{ kind: 'buy', secAgo: 12 * D, qty: 1, usd: 1 }])]]))).fundedBy).toBeUndefined(); // an earlier swap
    expect((await get('', base([[re('/transfers'), xfers(start)], [re('/trades'), swaps([{ kind: 'buy', secAgo: 2 * D, qty: 1, usd: 1 }])]]))).fundedBy).toMatchObject({ address: addr(6), kind: 'deployer' });
    expect((await get('', base([[re('/transfers'), xfers(start, true)]]))).fundedBy).toBeUndefined(); // transfers page cut
    expect((await get('', base([[re('/transfers'), xfers(start)], [re('/trades'), swaps([], true)]]))).fundedBy).toBeUndefined(); // trades page cut
  });

  it('pastCalls: a request with an alignment records the call; a repeat does not duplicate; other requests see it', async () => {
    expect((await get()).pastCalls).toEqual({ total: 0, stillHeld: 0 });
    const first = await get(tokenQs);
    expect(first.alignment).not.toBeNull();
    expect(first.pastCalls).toEqual({ total: 1, stillHeld: 1 }); // the current request included; the wallet holds MINT
    const [row] = await db.select().from(walletCalls);
    await get(`?token=${MINT}&postTs=${ago(9 * H)}`);
    const rows = await db.select().from(walletCalls);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.firstAskedAt).toEqual(row!.firstAskedAt);
    expect(rows[0]!.postTs.getTime()).toBe(NOW - 9 * H * 1000);
    await db.insert(walletCalls).values({ wallet: WALLET, mint: addr(5), postTs: new Date(NOW) }); // held: no; recorded: yes
    expect((await get()).pastCalls).toEqual({ total: 2, stillHeld: 1 });
    expect((await get(`?token=${MINT}`)).pastCalls).toEqual({ total: 2, stillHeld: 1 }); // a request without postTs records nothing
  });

  it('pastCalls is null without the wallet balances', async () => {
    await db.insert(walletCalls).values({ wallet: WALLET, mint: MINT, postTs: new Date(NOW) });
    expect((await get('', base([[re('/onchain/wallets/.+/balances'), 500]]))).pastCalls).toBeNull();
  });

  it('viewer: only with the query; shared tokens without money tokens; heldCalls null without recorded calls; one extra call', async () => {
    const plain = await get(`?token=${MINT}`);
    expect(plain.viewer).toBeUndefined();
    const before = urls.length;
    const withViewer = await get(`?token=${MINT}&viewer=${VIEWER}`);
    expect(urls.length).toBe(before + 1);
    expect(withViewer.viewer).toEqual({ sharedTokens: [{ mint: MINT, symbol: 'GIGA' }, { mint: MINT2, symbol: 'AAA' }], heldCalls: null });
    await db.insert(walletCalls).values([{ wallet: WALLET, mint: MINT, postTs: new Date(NOW) }, { wallet: WALLET, mint: addr(5), postTs: new Date(NOW) }]);
    const v = await get(`?viewer=${VIEWER}`, base([[re(`/onchain/wallets/${VIEWER}/balances`), bal([[MINT, 'GIGA']])]]));
    expect(v.viewer).toEqual({ sharedTokens: [{ mint: MINT, symbol: 'GIGA' }], heldCalls: 1 });
    expect((await get(`?viewer=${VIEWER}`, base([[re(`/onchain/wallets/${VIEWER}/balances`), 500]]))).viewer).toBeUndefined(); // refused extra call: field out, rest intact
  });

  it('CoinGecko calls: 4 without a token, 7 with token and postTs, one more with viewer', async () => {
    await get();
    expect(urls).toHaveLength(4); // pnl, balances, all trades, all transfers
    await get(tokenQs);
    expect(urls).toHaveLength(7); // + token trades, token transfers, token market
    await get(`${tokenQs}&viewer=${VIEWER}`);
    expect(urls).toHaveLength(8);
  });

  it('a refused or failed extra call leaves its fields out and keeps the old ones', async () => {
    const ok = await get(tokenQs);
    const b = await get(tokenQs, base([[re('/trades\\?(?!.*token=)'), 500], [re('/transfers\\?(?!.*token=)'), 500]]));
    expect(b).toMatchObject({ realizedPnlUsd: ok.realizedPnlUsd, topWinners: ok.topWinners, token: ok.token, alignment: ok.alignment, verdict: null, pnl30d: null, rugDeployerTransfers: null });
    expect(b.recentTrades).toBeUndefined();
    expect(b.fundedBy).toBeUndefined();
    expect(b.facts.map((f) => f.rule)).toEqual(ok.facts.map((f) => f.rule));
    const noTf = await get('', base([[re('/transfers'), 500]]));
    expect(noTf.verdict).toBeNull(); // no penalty and the transfers did not arrive: not a clean verdict
    expect(noTf.recentTrades).toBeDefined();
  });

  it('verdict kind: SHILLER with a recorded call, TRADER with a trade in 30 days, else UNKNOWN', async () => {
    const trade = base([[re('/trades'), swaps([{ kind: 'buy', secAgo: D, qty: 1, usd: 1 }])]]);
    const unknown = await get();
    expect(unknown.verdict).toMatchObject({ kind: 'UNKNOWN', score: 100, level: 'CLEAN', headline: { key: 'headline.wallet_unknown', params: {} }, computedBy: 'SCRY' });
    expect((await get('', trade)).verdict).toMatchObject({ kind: 'TRADER', headline: { key: 'headline.wallet_trader_clean' } });
    await db.insert(walletCalls).values({ wallet: WALLET, mint: addr(5), postTs: new Date(NOW) });
    expect((await get('', trade)).verdict).toMatchObject({ kind: 'SHILLER', headline: { key: 'headline.wallet_shiller_clean' } });
  });

  it('verdict from the route: a rug link, a deployer funder and free tokens lower the score; the heaviest one is the headline', async () => {
    await seedRug(MINT2, RUGGER, '3');
    await db.insert(insiderSets).values(insiderRow(MINT, addr(6), []));
    const freeTf = xfers([{ hash: 'free', secAgo: 5 * H, from: addr(5), mint: MINT }]);
    const funded = xfers([{ hash: 'old', secAgo: 9 * D, from: addr(6) }]);
    const funderOnly = await get(`?token=${MINT}`, base([[re('/transfers\\?.*token='), freeTf], [re('/transfers'), funded]]));
    expect(funderOnly.verdict).toMatchObject({ score: 65, level: 'CAUTION', headline: { key: 'headline.wallet_funded_by_deployer' } }); // 100 - 25 - 10
    const rug = await get('', base([[re('/transfers'), xfers([{ hash: 'r', secAgo: D, from: RUGGER }, { hash: 'old', secAgo: 9 * D, from: addr(6) }])]]));
    expect(rug.verdict).toMatchObject({ score: 10, level: 'DANGER', headline: { key: 'headline.wallet_rug_links', params: { n: 1 } } }); // 100 - 65 - 25
  });

  // ---- review round: a value shown as a fact is never better than the data ----
  const withTable = async <T>(name: string, f: () => Promise<T>): Promise<T> => {
    await tdb.pg.unsafe(`alter table ${name} rename to ${name}_off`);
    try { return await f(); } finally { await tdb.pg.unsafe(`alter table ${name}_off rename to ${name}`); }
  };
  const buyOnly = { data: [tokenTrades.data[0]] };
  const tokBuy: Table = [[re('/trades\\?.*token='), buyOnly]];
  const supplyless = [new RegExp(`/tokens/${MINT}\\?`), { data: { attributes: {} } }] as [RegExp, unknown];

  it('verdict: any incomplete input alone, with no penalty, gives null; complete inputs give CLEAN', async () => {
    const clean = await get(tokenQs, base(tokBuy));
    expect(clean.verdict).toMatchObject({ level: 'CLEAN', score: 100 });
    const nullWith = async (qs: string, over: Table) => (await get(qs, base(over))).verdict;
    expect(await nullWith('', [[re('/transfers'), 500]])).toBeNull();
    expect(await nullWith('', [[re('/transfers'), xfers([], true)]])).toBeNull(); // cut transfers
    expect(await nullWith('', [[re('/trades'), 500]])).toBeNull();
    expect(await nullWith('', [[re('/trades'), swaps([], true)]])).toBeNull(); // cut swaps
    expect(await nullWith(tokenQs, [supplyless, ...tokBuy])).toBeNull(); // the alignment could not be built
    expect(await nullWith(tokenQs, [[re('/transfers\\?.*token='), 500], ...tokBuy])).toBeNull(); // the free-token check could not be made
    expect(await withTable('insider_sets', () => nullWith('', [[re('/transfers'), xfers([{ hash: 'o', secAgo: D, from: addr(5) }])]]))).toBeNull(); // creator lookup failed
    expect(await withTable('wallet_calls', () => nullWith('', []))).toBeNull(); // recorded calls unreadable
  });

  it('verdict: a penalty found in partial data stands; rugDeployerTransfers is a lower bound on a cut page and null when nothing was found there', async () => {
    await seedRug(MINT2, RUGGER, '3');
    const rugRow = { hash: 'r', secAgo: D, from: RUGGER };
    const cut = await get('', base([[re('/transfers'), xfers([rugRow], true)]]));
    expect(cut.rugDeployerTransfers).toBe(1);
    expect(cut.verdict).toMatchObject({ score: 35, level: 'DANGER', headline: { key: 'headline.wallet_rug_links' } });
    const cutNone = await get('', base([[re('/transfers'), xfers([{ hash: 'o', secAgo: D, from: addr(5) }], true)]]));
    expect(cutNone.rugDeployerTransfers).toBeNull();
    const lookupFailed = await withTable('insider_sets', () => get('', base([[re('/transfers'), xfers([rugRow])]])));
    expect(lookupFailed.rugDeployerTransfers).toBeNull();
    expect(lookupFailed.verdict).toBeNull();
    const noSwaps = await get('', base([[re('/trades'), 500], [re('/transfers'), xfers([rugRow])]]));
    expect(noSwaps.verdict).toMatchObject({ score: 35 }); // the swaps are missing, the rug link is evidence
  });

  it('swap legs are not transfers: a wSOL leg of a sell is not the funder; the leg of a bought token is not a free token', async () => {
    const sell = swaps([{ kind: 'sell', secAgo: 5 * D, qty: 1, usd: 1, hash: 'x' }]);
    const legAndNew = xfers([{ hash: 'x', secAgo: 5 * D, from: addr(5) }, { hash: 'new', secAgo: D, from: addr(6) }]);
    expect((await get('', base([[re('/trades'), sell], [re('/transfers'), legAndNew]]))).fundedBy).toBeUndefined(); // the swap at 5 d is older than the only real transfer
    const funded = await get('', base([[re('/trades'), swaps([])], [re('/transfers'), legAndNew]]));
    expect(funded.fundedBy).toMatchObject({ address: addr(5) }); // without that swap, the leg is the oldest transfer: shown as the funder (the swap is not visible)
    // free tokens: the token-filtered trades page lacks the buy, the all-swaps page has it
    const leg = (hash: string) => xfers([{ hash, secAgo: 3 * H, from: addr(5), mint: MINT }]);
    const bought = swaps([{ kind: 'buy', secAgo: 3 * H, qty: 5, usd: 5, mint: MINT, hash: 'leg' }]);
    const tokOnly = (rows: unknown) => [[re('/transfers\\?.*token='), rows], [re('/trades\\?.*token='), { data: [] }], [re('/trades'), bought], [re('/transfers'), xfers([])]] as Table;
    expect((await get(`?token=${MINT}`, base(tokOnly(leg('leg'))))).verdict).toMatchObject({ score: 100 }); // bought, not free
    expect((await get(`?token=${MINT}`, base(tokOnly(leg('other'))))).verdict).toMatchObject({ score: 90, headline: { key: 'headline.wallet_free_tokens' } });
    expect((await get(`?token=${MINT}`, base([...tokOnly(leg('other')).slice(0, 2), [re('/trades'), swaps([], true)], [re('/transfers'), xfers([])]]))).verdict).toBeNull(); // legs cannot be told on a cut swaps page: the free-token penalty is skipped and nothing clean is claimed
  });

  it('fundedBy.kind is deployer or unknown, never wallet or exchange; left out when the creator lookup failed', async () => {
    const t = base([[re('/transfers'), xfers([{ hash: 'old', secAgo: 9 * D, from: addr(6) }])]]);
    expect((await get('', t)).fundedBy).toMatchObject({ kind: 'unknown' });
    expect((await withTable('insider_sets', () => get('', t))).fundedBy).toBeUndefined();
  });

  it('pnl30d: null when the pnl document bought more than the window did, when the token is missing from it, or a swap mint is unreadable', async () => {
    const hist: Sw[] = [{ kind: 'buy', secAgo: 20 * D, qty: 100, usd: 100 }, { kind: 'sell', secAgo: 19 * D, qty: 100, usd: 200 }];
    const doc = (buy: string | null) => ({ data: { attributes: { token_stats: buy === null ? [] : [{ token_address: MINT2, symbol: 'AAA', total_buy_token_amount: buy }] } } });
    const run = async (d: unknown, doc: unknown = swaps(hist)) => (await get('', base([[re('/onchain/wallets/.+/pnl'), d], [re('/trades'), doc]]))).pnl30d;
    expect(await run(doc('100'))).toMatchObject({ realizedUsd: 100 });
    expect(await run(doc('1000'))).toBeNull();
    expect(await run(doc(null))).toBeNull();
    const bad = swaps(hist) as { data: Array<{ attributes: Record<string, unknown> }> };
    bad.data.push({ attributes: { ...bad.data[0]!.attributes, tx_hash: 'bad', to_token_address: 'zzz' } });
    expect(await run(doc('100'), bad)).toBeNull();
  });

  it('a call is recorded only when the alignment found a buy before the post', async () => {
    const buyAfter = { data: [{ attributes: { tx_hash: 'a', block_timestamp: ago(3 * H), to_token_address: MINT, from_token_address: SOL, to_token_amount: '1000000', from_token_amount: '1' } }] };
    const noBuy = { data: [] };
    for (const doc of [buyAfter, noBuy]) {
      const b = await get(`?token=${MINT}&postTs=${ago(4 * H)}`, base([[re('/trades\\?.*token='), doc]]));
      expect(b.alignment).not.toBeNull();
      expect(b.pastCalls).toEqual({ total: 0, stillHeld: 0 });
      expect(b.verdict!.kind).not.toBe('SHILLER');
    }
    expect(await db.select().from(walletCalls)).toHaveLength(0);
    expect((await get(tokenQs)).verdict!.kind).toBe('SHILLER');
  });

  it('viewer.sharedTokens leaves out native SOL', async () => {
    const native = { data: { attributes: { balances: [{ token_type: 'native', address: '11111111111111111111111111111111', symbol: 'SOL', balance: '2', value_usd: '300' }, { token_type: 'spl', address: MINT, symbol: 'GIGA', balance: '5', value_usd: '4' }] } } };
    const b = await get(`?viewer=${VIEWER}`, base([[re('/onchain/wallets/.+/balances'), native]]));
    expect(b.viewer!.sharedTokens).toEqual([{ mint: MINT, symbol: 'GIGA' }]);
  });
});

describe('walletVerdict', () => {
  const none: VerdictIn = { calls: 0, trades30d: 0, rugTransfers: 0, alignment: null, fundedByDeployer: false, freeReceived: false, complete: true };
  const v = (i: VerdictIn) => walletVerdict(i)!;
  const align = (over: Record<string, unknown>) => ({ postTs: ago(0), firstBuyOffsetSec: -60, supplySharePct: 1, sellsAfterPost: 1, sellsAfterPostPct: 50, sellingNow: false, headline: { key: 'x', params: {} }, ...over }) as VerdictIn['alignment'];
  it('each penalty alone, with its headline', () => {
    expect(v({ ...none, rugTransfers: 3 })).toMatchObject({ score: 35, level: 'DANGER', headline: { key: 'headline.wallet_rug_links', params: { n: 3 } } });
    expect(v({ ...none, alignment: align({}) })).toMatchObject({ score: 60, level: 'CAUTION', headline: { key: 'headline.wallet_shiller_dumps', params: { pct: 50 } } });
    expect(v({ ...none, fundedByDeployer: true })).toMatchObject({ score: 75, level: 'CLEAN', headline: { key: 'headline.wallet_funded_by_deployer', params: {} } });
    expect(v({ ...none, freeReceived: true })).toMatchObject({ score: 90, level: 'CLEAN', headline: { key: 'headline.wallet_free_tokens', params: {} } });
  });
  it('dumps: sold half after a buy before the post, or selling now; sold less, or bought after the post, is not', () => {
    expect(v({ ...none, alignment: align({ sellsAfterPostPct: 49 }) }).score).toBe(100);
    expect(v({ ...none, alignment: align({ firstBuyOffsetSec: 60 }) }).score).toBe(100);
    expect(v({ ...none, alignment: align({ sellsAfterPostPct: 0, sellingNow: true }) }).score).toBe(60); // bought before the post, selling now
    expect(v({ ...none, alignment: align({ firstBuyOffsetSec: null, sellsAfterPostPct: 0, sellingNow: true }) }).score).toBe(100); // never bought: selling now is not a dump of a call
    expect(v({ ...none, alignment: align({ firstBuyOffsetSec: 60, sellsAfterPostPct: 100, sellingNow: true }) }).score).toBe(100); // bought after the post
  });
  it('the heaviest penalty names the headline; the score floors at 0; unknown inputs skip their penalty', () => {
    const all: VerdictIn = { ...none, rugTransfers: 1, alignment: align({}), fundedByDeployer: true, freeReceived: true };
    expect(v(all)).toMatchObject({ score: 0, headline: { key: 'headline.wallet_rug_links' } });
    expect(v({ ...all, rugTransfers: null })).toMatchObject({ score: 25, headline: { key: 'headline.wallet_shiller_dumps' } });
    expect(v({ ...none, calls: null, trades30d: null, rugTransfers: null }).kind).toBe('UNKNOWN');
  });
  it('no penalty on incomplete inputs is null; a penalty found in partial data stands', () => {
    expect(walletVerdict({ ...none, complete: false })).toBeNull();
    expect(walletVerdict({ ...none, rugTransfers: 2, complete: false })).toMatchObject({ score: 35, level: 'DANGER' });
    expect(walletVerdict({ ...none, alignment: align({}), complete: false })).toMatchObject({ score: 60, level: 'CAUTION' });
    // a light penalty leaves the level green: with an input missing that is still a clean verdict on missing data
    expect(walletVerdict({ ...none, freeReceived: true, complete: false })).toBeNull();
    expect(walletVerdict({ ...none, fundedByDeployer: true, complete: false })).toBeNull();
    expect(walletVerdict({ ...none, fundedByDeployer: true, freeReceived: true, complete: false })).toMatchObject({ score: 65, level: 'CAUTION' });
  });
  it('inputsComplete is true only when every input is', () => {
    const all = { swapsComplete: true, transfersComplete: true, creatorsRead: true, callsRead: true, alignmentBuilt: true, freeChecked: true };
    expect(inputsComplete(all)).toBe(true);
    for (const k of Object.keys(all)) expect(inputsComplete({ ...all, [k]: false })).toBe(false);
  });
  it('kind: SHILLER wins over TRADER', () => {
    expect(v({ ...none, calls: 1, trades30d: 5 }).kind).toBe('SHILLER');
    expect(v({ ...none, trades30d: 5 }).kind).toBe('TRADER');
  });
});

