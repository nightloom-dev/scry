// Test helpers and hand-written CoinGecko documents for the X-Ray routes.
// Documents below follow the SPEC; the ones the S4 spike checked (info is_honeypot, pool volumes, trades/range paging, top_traders balance) have the live shape.
import { generateKeyPairSync } from 'node:crypto';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { SignJWT } from 'jose';
import { expect } from 'vitest';
import { buildInsiderSet } from '../detector/cgshapes.js';
import { iso } from './parse.js';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import type { RwaRow, RwaStore } from './rwa.store.js';
import type { MintAccount } from './deep.js';

export const TOKEN = 'known-install-token';
export const NOW = Date.parse('2026-12-12T12:00:00Z');
/** The `top_traders` calls of a URL list (the fire-and-forget prefetch of scry-9t0.105 makes them): tests assert their number explicitly. */
export const topCalls = (urls: string[]) => urls.filter((u) => u.includes('top_traders'));
export const MINT = '3ssjFWv3QX4ni9GE4rkUV41yZk1AFeryJjQ36BdZRB5F';
export const OTHER = 'BgQ41Gv6nrCpz69auVzW5PNFquYsJ6eon3gswgGVuavX';
export const DEV = 'DgX9xEoN7RZGWevFVCy13JuzKsnmAx9B3VLfvoJxwqKn';
export const POOL = '5LnuAUg83ZoeP82vtWuYHZdDkyYavfnbdqV2KJTre9gC';
export const WALLET = 'GV5TqxnZEY6L73DbejRPf8ZcGBq4rEEoh2Vqa9fqbmCc';
export const RWA_MINT = '4GEXWVv8JaqAAb63nNpXpLhVAbBp4bqCRhps7SE8Dw6w';
export const TX = '2yX4QmtfumodxpP2jYXSargPKTSa3gHJ8SZdXxhBKu2gEKQhaSXt4MAaukX6B1Bi';
export const addr = (i: number) => ['6GLomKGTziuxykkLyECLNEzs2MKmJm8nEtnk1CN96zHp', 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL', 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH', 'So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE'][i]!;
export { iso };
export const ago = (sec: number) => iso(NOW - sec * 1000);

export const res = (status: number, body: unknown = {}) => ({ status, headers: { get: () => null }, json: async () => body });
/** Response of a fake endpoint: a body, an HTTP status, or 'hang' (never answers). */
export type Resp = unknown | number | 'hang';
export type Table = Array<[RegExp, Resp]>;
const nocache: CgCache = { get: async () => null, set: async () => {} };

/** First matching pattern wins (tested against path and query); no match = HTTP 500. */
export function fake(table: Table) {
  const urls: string[] = [];
  const fetch: CgFetch = async (url) => {
    const u = url.replace('https://pro-api.coingecko.com/api/v3', '');
    urls.push(u);
    const hit = table.find(([re]) => re.test(u));
    const r = hit?.[1];
    if (r === 'hang') return new Promise<never>(() => {});
    return typeof r === 'number' ? res(r) : hit ? res(200, r) : res(500);
  };
  return { fetch, urls };
}

/** The slice of Redis the limiters use (incr+expire in a transaction, get, ttl), in memory; windows never elapse. `counts` is readable and writable by tests. */
export function memRedis(counts: Map<string, number> = new Map()) {
  return {
    counts,
    get: async (k: string) => (counts.has(k) ? String(counts.get(k)) : null),
    ttl: async () => 30,
    multi: () => { let key = ''; const q = { incr: (k: string) => { key = k; return q; }, expire: () => q, exec: async () => { counts.set(key, (counts.get(key) ?? 0) + 1); return [[null, counts.get(key)], [null, 1]]; } }; return q; },
  };
}

const jwtKey = generateKeyPairSync('ed25519').privateKey;
const authOf = () => ({ installExists: async (t: string) => t === TOKEN, jwtKey, redis: memRedis(), prefix: 't:' } as unknown as AuthDeps); // one counter set per app: the X-Ray limit must not carry over between tests
/** `Authorization` header of a session JWT for `wallet` (accepted by the apps of `appWith`). */
export const bearer = async (wallet: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(wallet).setExpirationTime('5m').sign(jwtKey)}`;
export function appWith(table: Table, xray: { db?: PostgresJsDatabase; rwa?: RwaStore; mintAccount?: MintAccount; budgetMs?: number; deepBudgetMs?: number } = {}, withKey = true, cache: CgCache = nocache, clock: () => number = () => NOW, fetchDelayMs = 0, logs?: string[]) {
  const f = fake(table);
  const inner = f.fetch;
  if (fetchDelayMs) f.fetch = async (...a) => { await new Promise((r) => setTimeout(r, fetchDelayMs)); return inner(...a); }; // the upstream answers after the session check
  const cg = new CgClient({ apiKey: withKey ? 'k' : undefined, cache, governor: new CreditGovernor(100_000), fetch: f.fetch, sleep: async () => {}, now: clock });
  const app: FastifyInstance = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth: authOf(), cg, xray: { now: clock, ...xray } }, logs ? { logger: { level: 'info', stream: { write: (m: string) => { logs.push(m); } } } } : undefined);
  return { app, urls: f.urls };
}
export const getJson = async (app: FastifyInstance, url: string, token: string | null = TOKEN, headers: Record<string, string> = {}) => {
  const r = await app.inject({ method: 'GET', url, headers: { ...(token ? { 'x-install-token': token } : {}), ...headers } });
  return { status: r.statusCode, body: r.json() as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export const memRwa = (rows: RwaRow[]): RwaStore => ({
  byMint: async (m) => rows.find((r) => r.mint === m) ?? null,
  byAsset: async (id) => rows.filter((r) => r.rwaId.toLowerCase() === id.toLowerCase()),
});
export const splMint: MintAccount = async () => ({ owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', dataB64: Buffer.alloc(82).toString('base64') });

// ---- documents ----
export const infoDoc = (over: Record<string, unknown> = {}) => ({ data: { attributes: {
  address: MINT, name: 'Giga', symbol: 'GIGA', mint_authority: null, freeze_authority: null, is_honeypot: 'unknown', gt_score: 80, gt_verified: false,
  developer_address: DEV, developer_holding_percentage: 1, coingecko_coin_id: null, holders: { count: 900, distribution_percentage: { top_10: '25.0' } }, ...over } } });
export const poolAttrs = (over: Record<string, unknown> = {}) => ({ address: POOL, reserve_in_usd: '200000', pool_created_at: ago(10 * 86_400), ...over });
export const marketDoc = (over: Record<string, unknown> = {}, pool: Record<string, unknown> = {}, dex = 'meteora-damm-v2') => ({
  data: { attributes: { name: 'Giga', symbol: 'GIGA', price_usd: '0.5', fdv_usd: '1000000', market_cap_usd: null, total_supply: '1000000000000000', decimals: 6, ...over } },
  included: [{ type: 'pool', attributes: poolAttrs(pool), relationships: { dex: { data: { id: dex } } } }],
});
export const poolDoc = (over: Record<string, unknown> = {}) => ({ data: { attributes: {
  reserve_in_usd: '200000', pool_created_at: ago(10 * 86_400), locked_liquidity_percentage: '100',
  transactions: { m5: { buyers: 10, sellers: 5 } }, buy_volume_usd: { m5: '1000', h1: '2000' }, sell_volume_usd: { m5: '500', h1: '900' }, ...over } } });
export const priceDoc = (change = 5) => ({ data: { attributes: { token_prices: { [MINT]: '0.5' }, h24_price_change_percentage: { [MINT]: String(change) }, total_reserve_in_usd: { [MINT]: '200000' } } } });
export const holdersDoc = (pcts: number[], label: (i: number) => string | null = () => null) => ({ data: { attributes: { holders: pcts.map((p, i) => ({ address: addr(i % 10), label: label(i), percentage: String(p) })) } } });
export const tradersDoc = (rows: Array<[number, number]>) => ({ data: { attributes: { traders: rows.map(([b, s], i) => ({ address: addr(i), total_buy_token_amount: String(b), total_sell_token_amount: String(s), token_balance: i === 0 ? null : '1000' })) } } });
export const chartDoc = (pairs: Array<[number, number]>) => ({ data: { attributes: { token_holders_list: pairs.map(([secAgo, n]) => [Math.floor((NOW - secAgo * 1000) / 1000), n]) } } });
export const liqDoc = (rows: Array<{ kind: string; usd: number; secAgo: number; from?: string }>) => ({ data: rows.map((r) => ({ attributes: { kind: r.kind, volume_in_usd: String(r.usd), block_timestamp: ago(r.secAgo), tx_from_address: r.from ?? DEV, tx_hash: TX } })) });
export const tradesDoc = (rows: Array<{ kind: string; usd?: number; secAgo: number; from?: string; out?: number; slot?: number }>) => ({ data: rows.map((r) => ({ attributes: {
  kind: r.kind, volume_in_usd: String(r.usd ?? 0), block_timestamp: ago(r.secAgo), tx_from_address: r.from ?? DEV, to_token_amount: String(r.out ?? 0), block_number: r.slot ?? 1, tx_hash: TX } })) });
/** Minute candles, newest first as CoinGecko sends them: `[minutes ago, close]`. */
export const ohlcvDoc = (rows: Array<[number, number]>) => ({ data: { attributes: { ohlcv_list: rows.map(([min, c]) => [Math.floor(NOW / 1000) - min * 60, c, c, c, c, 1]) } } });
export const pnlDoc = (stats: Array<{ buys: number; sells: number }>) => ({ data: { attributes: { token_stats: stats.map((s, i) => ({ token_address: addr(i), total_buy_count: s.buys, total_sell_count: s.sells })) } } });
export const searchDoc = (rows: Array<{ a: string; symbol?: string; reserve?: number; ageSec?: number; coin?: string | null }>) => ({
  data: rows.map((r) => ({ attributes: { address: `pool-${r.a}`, reserve_in_usd: String(r.reserve ?? 1000), pool_created_at: ago(r.ageSec ?? 3600) }, relationships: { base_token: { data: { id: `solana_${r.a}` } } } })),
  included: rows.map((r) => ({ id: `solana_${r.a}`, type: 'token', attributes: { address: r.a, symbol: r.symbol ?? 'GIGA', name: 'Giga', coingecko_coin_id: r.coin ?? null } })),
});
export const multiDoc = (rows: Array<{ a: string; price?: number }>) => ({ data: rows.map((r) => ({ attributes: { address: r.a, price_usd: String(r.price ?? 0.1) } })) });

/** A healthy deep token: every deep source arrives and nothing fires. Overrides replace entries by pattern source. */
export const healthy = (): Table => [
  [/\/info(\?|$)/, infoDoc()],
  [/\/tokens\/multi\//, multiDoc([{ a: MINT }])],
  [new RegExp(`/tokens/${MINT}\\?`), marketDoc()],
  [/token_price/, priceDoc()],
  [/top_holders/, holdersDoc([2, 2, 2, 2, 2, 2, 2, 2, 2, 2])],
  [/top_traders/, tradersDoc([[100, 10], [100, 10], [100, 10], [100, 10], [100, 10]])],
  [/holders_chart/, chartDoc([[0, 1000], [90_000, 900]])],
  [/liquidity_events/, liqDoc([])],
  [/\/trades\/range/, tradesDoc([])],
  [new RegExp(`/tokens/${MINT}/trades`), tradesDoc([])],
  [/\/pools\/[^/?]+\?/, poolDoc()],
  [/ohlcv\/minute/, ohlcvDoc([[1, 0.51], [2, 0.5]])],
  [/\/wallets\/.+\/pnl/, pnlDoc([])],
  [/search\/pools/, searchDoc([{ a: MINT }])],
];
/** `healthy()` with some entries replaced (matched by the source string of their pattern) or prepended. */
export const withOver = (over: Table): Table => [...over, ...healthy()];
/** An `insider_sets` row as `refreshInsiderSet` writes it (same `buildInsiderSet`, same `meta`): `addresses` is `{ address: role }`, the creator is in `meta`. */
export const insiderRow = (mint: string, creator: string | undefined, holders: string[]) => {
  const set = buildInsiderSet({ info: { creator, supply: 1000 }, holders: holders.map((address) => ({ address, amount: 10 })), traders: [], lpAdds: [] });
  const meta = { creator: set.creator, creatorBalance: set.creatorBalance, topHolders: set.topHolders, supply: set.supply, snapshotAt: 0 };
  return { mint, addresses: set.insiders, meta };
};

/** A trade of `mint` (default MINT) as the trades endpoints list it: `buy` pays `paid` of `with` for it, `sell` receives `paid` of `with`. */
export const trade = (side: 'buy' | 'sell', usd: number | null, secAgo: number, o: { with?: string; paid?: number; from?: string; hash?: string; mint?: string } = {}) => ({ attributes: {
  kind: side, tx_hash: o.hash ?? `${TX}${secAgo}`, tx_from_address: o.from ?? addr(0), block_timestamp: ago(secAgo), volume_in_usd: usd === null ? null : String(usd),
  from_token_address: side === 'buy' ? (o.with ?? addr(3)) : (o.mint ?? MINT), to_token_address: side === 'buy' ? (o.mint ?? MINT) : (o.with ?? addr(3)),
  from_token_amount: String(side === 'buy' ? (o.paid ?? 1) : 100), to_token_amount: String(side === 'buy' ? 100 : (o.paid ?? 1)) } });
export const flowDoc = (rows: unknown[]) => ({ data: rows });
export const PT = /\/pools\/[^/]+\/trades(\?|$)/;

/** Key rule for "answer matches the shared fixture" (ADR-0024): every fixture key is in the answer, and an answer key the fixture lacks must be in `adr0024` (fields the server fills before the fixture has them). `dbOnly` fixture keys may be absent: the test has no database to fill them. */
export function expectKeys(answer: object, fixture: object, adr0024: string[] = [], what = 'answer', dbOnly: string[] = []) {
  const a = Object.keys(answer), f = Object.keys(fixture);
  expect(f.filter((k) => !a.includes(k) && !dbOnly.includes(k)), `${what}: fixture keys missing from the answer`).toEqual([]);
  expect(a.filter((k) => !f.includes(k) && !adr0024.includes(k)), `${what}: unknown extra keys in the answer`).toEqual([]);
}
