// POST /v1/resolve and /v1/resolve/quick: extracted entities -> targets (SPEC 5.4, 4.4).
// OCR variants are generated on the device (`ocrVariants` in @scry/shared, capped at 64 and 3 substitutions);
// the server only checks which of the sent strings exist on chain, in one getMultipleAccounts pass per request.
import { Address, Candidate, DAMM_V2_PROGRAM_ID, isBase58Pubkey, PUMPSWAP_PROGRAM_ID, routes, USDC_MINT, WSOL_MINT, type EntityInput, type I18n, type Level, type ResolveResponse } from '@scry/shared';
import { address, signature } from '@solana/kit';
import { and, like, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { apiError, within } from '../api/errors.js';
import type { CgClient, CgResult } from '../cg/client.js';
import { bare, includedTokens, parseMulti, type Tok } from '../cg/parse.js';
import { CG_TTL } from '../cg/ttl.js';
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../trade/tx.js';
import { tokenIndex } from '../db/schema.js';
import type { Rpc } from '../rpc/client.js';
import { R19_PTS } from '../radar/config.js';
import { FAST_PATH_BUDGET_MS, LEVEL_DANGER_BELOW, type DexIds } from '../xray/rules.config.js';
import { RWA_ASSET_QUERY, rwaAttrsOf, rwaTokensOf } from '../xray/rwa.js';
import type { RwaStore } from '../xray/rwa.store.js';
import { rwaIdOf } from '../xray/ticker.js';
import { parseBalances } from '../xray/wallet.parse.js';
import { prefetchTopTraders } from '../xray/prefetch.js';
import { buildXray, fastRequests, num, type Src } from '../xray/token.js';
import { readLpFlag } from '../xray/lpflag.js';
import type { CrowdVotes } from '../xray/crowd.js';
import { crowdSlots } from '../xray/crowd.db.js';
import type { Slot } from '../xray/sink.js';
import { errName } from '../api/log.js';

export const RPC_BATCH = 100; // getMultipleAccounts key limit
export const MULTI_BATCH = 50; // tokens/multi address limit (SPEC 5.3)
export const MAX_CHOICES = 8; // candidates offered when several OCR variants / index rows match
/** Per-request budgets: entities past them come back `unknown` with `resolve.limit_reached`. */
export const MAX_RPC_KEYS = 400;
export const MAX_CG_CALLS = 8;
export const RPC_TIMEOUT_MS = 3000; // one deadline for the account fetch and the transaction lookups together
export const MAX_TX_LOOKUPS = 3; // getTransaction calls per /v1/resolve; /resolve/quick makes none
/** The mobile overlay gives up after 1 s and never retries: quick answers by then with whatever has arrived. */
export const QUICK_DEADLINE_MS = 700;
/** The answer itself must still fit: a chip waits for the radar until the deadline minus this. */
export const QUICK_MARGIN_MS = 50;
export const PEEK_TIMEOUT_MS = 200; // a cache read that is slower counts as a miss
/** Largest legitimate bodies: 50 entities x (value + 64 variants, ~3.1 KB) for resolve; 20 for quick. */
export const RESOLVE_BODY_LIMIT = 192 * 1024;
export const QUICK_BODY_LIMIT = 80 * 1024;
const SLICE = 166; // enough to see a mint's size (82) and the Token-2022 account type byte at offset 165

/** AMM programs (SPEC 5.4.1); PumpSwap and DAMM v2 come from @scry/shared. */
const POOL_PROGRAMS = new Set([
  PUMPSWAP_PROGRAM_ID, DAMM_V2_PROGRAM_ID,
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8', 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C',
  'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
  'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo', '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
]);
const LINK_HOSTS = ['geckoterminal.com', 'coingecko.com', 'dexscreener.com', 'birdeye.so', 'solscan.io', 'explorer.solana.com', 'pump.fun', 'meteora.ag', 'raydium.io', 'jup.ag'];

type Kind = 'token' | 'wallet' | 'pool' | 'tx' | 'ticker' | 'unknown';
type Cand = Tok;
type Res = { type: Kind; confidence: 'high' | 'medium' | 'low'; candidates: Cand[]; hint?: I18n };
type Acct = { owner: string; data: Uint8Array } | null;
type Row = { id?: string; type?: string; attributes?: Record<string, unknown>; relationships?: Record<string, { data?: { id?: string } }> };
class LimitError extends Error {}
class MissError extends Error {}
type Doc = { data?: Row | Row[]; included?: Row[] };
type RpcFn = (cluster: 'mainnet') => Pick<Rpc, 'getMultipleAccounts' | 'getTransaction'>;

export type ResolveOpts = {
  auth: preHandlerAsyncHookHandler;
  /** Auth for resolve/quick: its own kind from the routes table. */
  quickAuth?: preHandlerAsyncHookHandler;
  rpc?: RpcFn;
  rpcTimeoutMs?: number;
  quickDeadlineMs?: number;
  cg?: CgClient;
  db?: PostgresJsDatabase;
  dexIds?: DexIds;
  budgetMs?: number;
  /** RWA allow-list: the Solana mints of a tokenized asset (SPEC 5.4.2 p.1). */
  rwa?: RwaStore;
};

const chunk = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));
const hint = (key: string, params: Record<string, string | number> = {}): I18n => ({ key, params });
const unknown = (key: string): Res => ({ type: 'unknown', confidence: 'low', candidates: [], hint: hint(key) });
const blank = (a: string): Cand => ({ address: a, symbol: null, name: null, logoUrl: null, reserveUsd: null });

/** Address or transaction inside a supported link. Only mainnet links: a `cluster=` other than mainnet is refused. */
export function parseLink(url: string): { tx: string | true } | { address: string } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (!LINK_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return null;
  const cluster = u.searchParams.get('cluster');
  if (cluster && cluster !== 'mainnet-beta' && cluster !== 'mainnet') return null;
  const path = u.pathname.split('/');
  const t = path.findIndex((p) => p === 'tx' || p === 'transaction');
  if (t >= 0) return { tx: /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(path[t + 1] ?? '') ? path[t + 1]! : true };
  const parts = [...u.pathname.split(/[/-]/), ...u.searchParams.values()];
  const a = parts.find((p) => isBase58Pubkey(p) && p !== WSOL_MINT && p !== USDC_MINT) ?? parts.find((p) => isBase58Pubkey(p));
  return a ? { address: a } : null;
}

const isMint = (a: NonNullable<Acct>) =>
  (a.owner === TOKEN_PROGRAM && a.data.length === 82) || (a.owner === TOKEN_2022_PROGRAM && (a.data.length === 82 || (a.data.length === SLICE && a.data[165] === 1)));
const kindOf = (a: Acct): Kind | 'none' => !a ? 'none' : isMint(a) ? 'token' : a.owner === SYSTEM_PROGRAM ? 'wallet' : POOL_PROGRAMS.has(a.owner) ? 'pool' : 'unknown';
/** A wallet when the balances answer (live: `data.attributes.balances`, S4) holds a non-zero amount; the xray parser reads both shapes. */
const hasBalance = (doc: unknown) => (parseBalances(doc) ?? []).some((b) => (b.amount ?? 0) > 0);

export async function resolveRoutes(app: FastifyInstance, opts: ResolveOpts) {
  const budget = opts.budgetMs ?? FAST_PATH_BUDGET_MS;
  const rpcMs = opts.rpcTimeoutMs ?? RPC_TIMEOUT_MS;

  /**
   * One request's CoinGecko access. A slot is taken only on a cache miss (`peek` is free), identical lookups share one
   * promise and one slot, and peek+claim run through a queue so slots go out in call order. One slot is reserved for
   * the tokens/multi metadata call so ticker lookups cannot starve it.
   */
  function session(reserveMulti = true) {
    let left = MAX_CG_CALLS - (reserveMulti ? 1 : 0);
    let reserve = reserveMulti ? 1 : 0;
    const claim = (multi: boolean) => (multi && reserve > 0 ? (reserve--, true) : left > 0 ? (left--, true) : false);
    const memo = new Map<string, Promise<unknown>>();
    let queue: Promise<unknown> = Promise.resolve();
    const cgGet = <T>(path: string, query: Record<string, string | number | boolean>, ttlSec: number, o: { multi?: boolean; cacheOnly?: boolean } = {}): Promise<CgResult<T>> => {
      const cg = opts.cg;
      if (!cg) return Promise.reject(new Error('no cg'));
      const key = `${path}?${JSON.stringify(query)}`;
      const known = memo.get(key);
      if (known) return known as Promise<CgResult<T>>;
      const p = (async () => {
        const peeked = within(cg.peek<T>(path, query, ttlSec), PEEK_TIMEOUT_MS).catch(() => undefined); // all peeks run in parallel; late or failed = miss
        const prev = queue; // taken synchronously: the slot order is the call order
        let done!: () => void;
        queue = new Promise<void>((r) => { done = r; });
        const hit = await peeked;
        if (hit || o.cacheOnly) {
          void prev.then(done);
          if (hit) return hit;
          throw new MissError();
        }
        await prev;
        try {
          if (!claim(o.multi === true)) throw new LimitError();
        } finally { done(); }
        return within(cg.get<T>(path, query, { ttlSec, priority: 1 }), budget);
      })();
      if (!o.cacheOnly) memo.set(key, p);
      return p;
    };
    return { cgGet };
  }
  type Session = ReturnType<typeof session>;

  const tokensOf = (d: Doc): Map<string, Cand> => includedTokens(d);
  const byLiquidity = (c: Cand[]) => [...c].sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0)).slice(0, MAX_CHOICES);

  /** Fills name, symbol, logo and liquidity of bare candidates through tokens/multi (<= 50 per call); failures leave nulls. */
  async function describe(s: Session, results: Res[]) {
    const need = [...new Set(results.flatMap((r) => r.candidates).filter((c) => c.symbol === null && c.name === null).map((c) => c.address))];
    const meta = new Map<string, Cand>();
    await Promise.allSettled(chunk(need, MULTI_BATCH).map(async (c) => {
      const d = (await s.cgGet<Doc>(`/onchain/networks/solana/tokens/multi/${c.join(',')}`, {}, CG_TTL.tokensMulti, { multi: true })).data;
      for (const r of parseMulti(d, (x) => Address.safeParse(x).success)) meta.set(r.address, { address: r.address, symbol: r.symbol, name: r.name, logoUrl: r.logoUrl, reserveUsd: r.reserveUsd });
    }));
    for (const r of results) r.candidates = r.candidates.map((c) => (c.symbol === null && c.name === null ? (meta.get(c.address) ?? c) : c));
  }

  const searchPools = async (s: Session, query: string): Promise<Cand[]> => {
    const d = (await s.cgGet<Doc>('/onchain/search/pools', { query, network: 'solana', include: 'base_token,quote_token,dex' }, CG_TTL.searchPools)).data;
    const toks = tokensOf(d);
    const out = new Map<string, Cand>();
    for (const p of Array.isArray(d.data) ? d.data : []) {
      const c = toks.get(bare(p.relationships?.base_token?.data?.id) ?? '');
      if (!c) continue;
      const reserve = num(p.attributes?.reserve_in_usd);
      const prev = out.get(c.address);
      if (!prev || (reserve ?? 0) > (prev.reserveUsd ?? 0)) out.set(c.address, { ...c, reserveUsd: reserve });
    }
    return [...out.values()].sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0)); // the whole list: callers filter first, then take MAX_CHOICES
  };

  /** An address known to exist (or not) on chain -> type + candidates (SPEC 5.4.1). */
  async function classify(s: Session, addr: string, acct: Acct, enrich: boolean): Promise<Res> {
    const k = kindOf(acct);
    if (k === 'token') return { type: 'token', confidence: 'high', candidates: [blank(addr)] };
    if (k === 'wallet') return { type: 'wallet', confidence: 'high', candidates: [] };
    if (k === 'pool') {
      if (!enrich) return { type: 'pool', confidence: 'high', candidates: [] };
      try {
        const d = (await s.cgGet<Doc>(`/onchain/networks/solana/pools/${addr}`, { include: 'base_token' }, CG_TTL.pool)).data;
        const base = bare((Array.isArray(d.data) ? undefined : d.data)?.relationships?.base_token?.data?.id);
        return { type: 'pool', confidence: 'high', candidates: base && isBase58Pubkey(base) ? [blank(base)] : [] };
      } catch { return { type: 'pool', confidence: 'high', candidates: [] }; } // the pool type alone is still an answer
    }
    if (k === 'none' && enrich) { // no account: a wallet only if CoinGecko knows a non-zero balance there (5.4.1)
      try {
        const d = (await s.cgGet<Doc>(`/onchain/wallets/${addr}/balances`, { networks: 'solana' }, CG_TTL.wallet)).data;
        return hasBalance(d) ? { type: 'wallet', confidence: 'medium', candidates: [] } : unknown('resolve.not_found');
      } catch (err) { return unknown(err instanceof LimitError ? 'resolve.limit_reached' : 'resolve.market_data_unavailable'); }
    }
    return unknown(k === 'none' ? 'resolve.not_found' : 'resolve.unknown_account');
  }

  async function truncated(s: Session, e: Extract<EntityInput, { kind: 'truncated' }>, tickers: string[], enrich: boolean): Promise<Res> {
    const b58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
    if (!b58.test(e.prefix) || !b58.test(e.suffix)) return unknown('resolve.truncated_none');
    // 5.4.3 step 3: in addition to the index, search by the ticker that stood next to it (the first one). Started first so
    // its slot is taken in input order; the index lookup runs meanwhile.
    const search = enrich && tickers.length > 0 ? searchPools(s, tickers[0]!) : null;
    search?.catch(() => {});
    const found = new Map<string, Cand>();
    let failed = false;
    if (opts.db) try {
      const rows = await opts.db.select().from(tokenIndex)
        .where(and(like(tokenIndex.prefix8, `${e.prefix}%`), like(tokenIndex.suffix8, `%${e.suffix}`)))
        .orderBy(sql`${tokenIndex.lastSeen} desc`).limit(MAX_CHOICES + 1);
      for (const r of rows) found.set(r.mint, { address: r.mint, symbol: r.symbol, name: r.name, logoUrl: null, reserveUsd: null });
    } catch (err) { failed = true; app.log.warn({ errName: errName(err) }, 'resolve: token_index lookup failed'); }
    let limited = false;
    if (search) try {
      for (const c of await search) if (c.address.startsWith(e.prefix) && c.address.endsWith(e.suffix)) found.set(c.address, c);
    } catch (err) { if (err instanceof LimitError) limited = true; else failed = true; }
    const list = [...found.values()];
    if (!list.length) return unknown(failed ? 'resolve.index_unavailable' : limited ? 'resolve.limit_reached' : 'resolve.truncated_none');
    if (list.length === 1) {
      const hit = tickers.some((t) => t.toLowerCase() === list[0]!.symbol?.toLowerCase());
      return { type: 'token', confidence: hit ? 'high' : 'medium', candidates: list };
    }
    return { type: 'token', confidence: 'low', candidates: byLiquidity(list), hint: hint('resolve.choose', { count: list.length }) };
  }

  /** `matched`: the symbol is an RWA (`mints` may be empty); `none`: `rwas/list` answered and does not have it; `unknown`: the lookup did not complete. */
  type RwaLookup = { state: 'matched' | 'none'; mints: string[] };
  /** SPEC 5.4.2 p.1: the Solana mints of the RWA whose symbol equals `symbol` (`rwas/list`, then the allow-list, else `rwas/{id}`). */
  async function rwaLookup(s: Session, symbol: string): Promise<RwaLookup> {
    const id = rwaIdOf((await s.cgGet<unknown>('/rwas/list', {}, CG_TTL.rwa)).data, symbol);
    if (id === undefined) throw new Error('unexpected rwas/list shape');
    if (!id) return { state: 'none', mints: [] };
    let mints: string[] = [];
    try { if (opts.rwa) mints = (await opts.rwa.byAsset(id)).map((r) => r.mint); } catch { /* allow-list unreadable: the asset document names the tokens */ }
    if (!mints.length) {
      const aa = rwaAttrsOf((await s.cgGet<unknown>(`/rwas/${encodeURIComponent(id)}`, RWA_ASSET_QUERY, CG_TTL.rwa)).data);
      mints = aa ? rwaTokensOf(aa).map((t) => t.mint) : [];
    }
    return { state: 'matched', mints: [...new Set(mints)].slice(0, MAX_CHOICES) };
  }
  /** The RWA candidates of a ticker result: they stay in front when `run` sorts the rest by liquidity. */
  const rwaGroup = new WeakMap<Res, Set<string>>();

  async function ticker(s: Session, symbol: string): Promise<Res> {
    const sym = symbol.toLowerCase();
    const [pools, rwa] = await Promise.allSettled([
      searchPools(s, symbol).then((l) => l.filter((x) => x.symbol?.toLowerCase() === sym)),
      within(rwaLookup(s, symbol), budget), // one deadline for the whole RWA branch
    ]);
    const mints = rwa.status === 'fulfilled' ? rwa.value.mints : [];
    const c = [...mints.map(blank), ...(pools.status === 'fulfilled' ? pools.value : [])] // the RWA group first
      .filter((x, i, all) => all.findIndex((y) => y.address === x.address) === i).slice(0, MAX_CHOICES);
    if (c.length) {
      // a pool token is `high` only when the server could rule out that the symbol is an RWA, or the token is one of its mints
      const ruledOut = rwa.status === 'fulfilled' && rwa.value.state === 'none';
      const high = c.length === 1 && (ruledOut || mints.includes(c[0]!.address));
      const res: Res = { type: 'ticker', confidence: high ? 'high' : 'medium', candidates: c, hint: c.length > 1 ? hint('resolve.choose', { count: c.length }) : undefined };
      rwaGroup.set(res, new Set(mints));
      return res;
    }
    if (pools.status === 'fulfilled') return rwa.status === 'rejected' && rwa.reason instanceof LimitError ? unknown('resolve.limit_reached') : { type: 'ticker', confidence: 'low', candidates: [], hint: hint('resolve.ticker_not_found') };
    return pools.reason instanceof LimitError ? unknown('resolve.limit_reached') : { type: 'ticker', confidence: 'low', candidates: [], hint: hint('resolve.market_data_unavailable') };
  }

  /** Mints a transaction touched, from its parsed token balances; empty on any failure (SPEC 5.4.4). */
  async function txMints(sig: string): Promise<Cand[]> {
    try {
      const tx = await opts.rpc!('mainnet').getTransaction(signature(sig), { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }).send();
      const bal = [...(tx?.meta?.preTokenBalances ?? []), ...(tx?.meta?.postTokenBalances ?? [])];
      const mints = bal.map((b) => (b as { mint?: unknown }).mint).filter((m): m is string => typeof m === 'string' && Address.safeParse(m).success && isBase58Pubkey(m));
      return [...new Set(mints)].slice(0, MAX_CHOICES).map(blank);
    } catch { return []; }
  }

  /** Fills `out` chunk by chunk; the caller's deadline decides what is late (absent keys answer rpc_unavailable). */
  const accountsFor = (keys: string[], out: Map<string, Acct>) =>
    Promise.allSettled(chunk(keys, RPC_BATCH).map(async (ks) => {
      const { value } = await opts.rpc!('mainnet').getMultipleAccounts(ks.map((k) => address(k)), { encoding: 'base64', dataSlice: { offset: 0, length: SLICE } }).send();
      ks.forEach((k, j) => {
        const v = value[j] as { owner: string; data: [string, string] } | null | undefined;
        out.set(k, v ? { owner: v.owner, data: Buffer.from(v.data[0], 'base64') } : null);
      });
    }));

  type RunOpts = { skip?: Set<number>; allowTx?: boolean; enrich: boolean };
  async function run(entities: EntityInput[], tickers: string[], s: Session, o: RunOpts): Promise<Res[]> {
    // plan in input order: which strings need an on-chain look, within the key budget
    const chosen = new Set<string>();
    const txSigs = new Set<string>();
    const plan = entities.map((e, i) => {
      const l = e.kind === 'link' ? parseLink(e.url) : null;
      const raw = o.skip?.has(i) ? [] : e.kind === 'address' ? [e.value, ...(e.ocrVariants ?? [])] : l && 'address' in l ? [l.address] : [];
      const keys = [...new Set(raw)].filter((k) => Address.safeParse(k).success && isBase58Pubkey(k));
      const sig = o.allowTx && l && 'tx' in l && l.tx !== true && (txSigs.has(l.tx) || txSigs.size < MAX_TX_LOOKUPS) ? l.tx : null;
      const fresh = keys.filter((k) => !chosen.has(k)).length + (sig && !txSigs.has(sig) ? 1 : 0);
      if (chosen.size + txSigs.size + fresh > MAX_RPC_KEYS) return { keys, limited: true, link: l, sig: null };
      keys.forEach((k) => chosen.add(k));
      if (sig) txSigs.add(sig);
      return { keys, limited: false, link: l, sig };
    });
    // account fetch and transaction lookups run in parallel under one deadline
    const accts = new Map<string, Acct>();
    const txs = new Map<string, Cand[]>();
    if (opts.rpc && (chosen.size || txSigs.size)) {
      const work = Promise.allSettled([accountsFor([...chosen], accts), ...[...txSigs].map(async (sig) => { txs.set(sig, await txMints(sig)); })]);
      await within(work, rpcMs).catch(() => {}); // late = absent from the maps
    } else if (chosen.size) app.log.warn('resolve: rpc not configured');

    const results = await Promise.all(entities.map(async (e, i): Promise<Res> => {
      try {
        const { keys, limited, link, sig } = plan[i]!;
        const r = await (async (): Promise<Res> => {
          if (o.skip?.has(i)) return unknown('resolve.not_found');
          if (e.kind === 'ticker') return o.enrich ? await ticker(s, e.symbol) : { type: 'ticker', confidence: 'low', candidates: [] };
          if (e.kind === 'truncated') return await truncated(s, e, tickers, o.enrich);
          if (e.kind === 'link') {
            if (!link) return unknown('resolve.unsupported_link');
            if ('tx' in link) return { type: 'tx', confidence: 'high', candidates: sig ? (txs.get(sig) ?? []) : [], hint: hint('resolve.transaction') };
          }
          if (limited) return unknown('resolve.limit_reached');
          if (!keys.length) return unknown('resolve.not_found');
          if (keys.some((k) => !accts.has(k))) return unknown('resolve.rpc_unavailable');
          const live = keys.filter((k) => accts.get(k));
          if (keys.length === 1 || live.length === 0) return await classify(s, keys[0]!, accts.get(keys[0]!) ?? null, o.enrich); // one string or none on chain: the first is the reading
          if (live.length === 1) return await classify(s, live[0]!, accts.get(live[0]!)!, o.enrich); // exactly one OCR variant exists: accepted
          const kinds = new Set(live.map((k) => kindOf(accts.get(k)!)));
          return { type: kinds.size === 1 && kinds.has('token') ? 'token' : 'unknown', confidence: 'low', candidates: live.slice(0, MAX_CHOICES).map(blank), hint: hint('resolve.choose', { count: live.length }) };
        })();
        r.candidates = r.candidates.filter((c) => Candidate.safeParse(c).success); // no upstream value may fail the batch parse
        return r;
      } catch (err) { // one bad entity never fails the batch
        app.log.warn({ errName: errName(err) }, 'resolve: entity failed');
        return unknown('resolve.failed');
      }
    }));
    if (o.enrich) await describe(s, results);
    for (const r of results) {
      r.candidates = r.candidates.filter((c) => Candidate.safeParse(c).success);
      const fixed = rwaGroup.get(r);
      if (fixed) r.candidates = [...r.candidates.filter((c) => fixed.has(c.address)), ...byLiquidity(r.candidates.filter((c) => !fixed.has(c.address)))].slice(0, MAX_CHOICES);
      else if (r.hint?.key === 'resolve.choose') r.candidates = byLiquidity(r.candidates);
    }
    return results;
  }

  const r = routes.resolve;
  app.post(r.path, { preHandler: opts.auth, bodyLimit: RESOLVE_BODY_LIMIT }, async (req, reply) => {
    const body = r.body.safeParse(req.body);
    if (!body.success) return reply.code(400).send(apiError('invalid_request', 'invalid resolve request'));
    const res = await run(body.data.entities, body.data.contextTickers ?? [], session(), { enrich: true, allowTx: true });
    const out: ResolveResponse = { results: res.map((x, index) => ({ index, type: x.type, confidence: x.confidence, candidates: x.candidates, ...(x.hint ? { hint: x.hint } : {}) })) };
    return reply.send(r.response.parse(out));
  });

  /**
   * R19 for the overlay: ONE batched read (`crowdSlots`) for every mint of a request that was not asked for yet, memoized per mint.
   * No database wired = not asked (undefined). A failed or late read is 'failed' for each of its mints.
   */
  const crowdReader = () => {
    const memo = new Map<string, Promise<Slot<CrowdVotes>>>();
    const preload = (mints: string[]) => {
      const need = [...new Set(mints)].filter((m) => !memo.has(m));
      if (!opts.db || !need.length) return;
      const all = crowdSlots(opts.db, need, opts.quickDeadlineMs ?? QUICK_DEADLINE_MS, Date.now()); // never longer than the deadline
      for (const m of need) memo.set(m, all.then((x) => x.get(m)!));
    };
    return { preload, get: (m: string) => { preload([m]); return memo.get(m); } };
  };
  type Crowd = ReturnType<typeof crowdReader>;

  /**
   * Level from the fast verdict (the same two CoinGecko requests as GET /v1/xray/token, plus R19 from the database); null = no answer.
   * The radar read runs beside the lookups and nothing waits for it until a level is known. R19 is one `warn` fact (R19_PTS, xray/crowd.ts),
   * so it can only add penalty: DANGER never changes, CAUTION changes only when its score is under LEVEL_DANGER_BELOW + R19_PTS, CLEAN can become CAUTION.
   * Only those levels wait, and only until `until` (an absolute time: the quick deadline minus a margin). The overlay has no partial flag:
   * an unreadable or late radar never gives a confident CLEAN, it gives null (grey chip); a level it cannot change is kept.
   */
  async function levelOf(s: Session, crowd: Crowd, mint: string, cacheOnly: boolean, until: number): Promise<Level | null> {
    const lpP = readLpFlag(opts.cg, mint); // the feed's card, read beside the lookups (never rejects)
    const [i, m] = fastRequests(mint).map((q) => s.cgGet<Src['data']>(q.path, q.query, q.ttlSec, { cacheOnly }));
    const [info, market] = await Promise.allSettled([i!, m!]);
    if (info.status === 'rejected') return null;
    if (!cacheOnly && opts.cg) prefetchTopTraders(opts.cg, [mint]); // ahead of a deep X-Ray of this token
    const mk = market.status === 'fulfilled' ? market.value : undefined;
    const lp = await lpP;
    const base = buildXray(mint, info.value, mk, opts.dexIds, { lp }).verdict;
    const slotP = crowd.get(mint);
    if (!slotP || base.level === 'DANGER' || (base.level === 'CAUTION' && base.score >= LEVEL_DANGER_BELOW + R19_PTS)) return base.level;
    const radar = await within(slotP, Math.max(0, until - Date.now())).catch(() => 'failed' as const);
    const v = buildXray(mint, info.value, mk, opts.dexIds, { crowd: radar, lp }).verdict;
    return radar === 'failed' && v.level === 'CLEAN' ? null : v.level;
  }

  const q = routes.resolveQuick;
  app.post(q.path, { preHandler: opts.quickAuth ?? opts.auth, bodyLimit: QUICK_BODY_LIMIT }, async (req, reply) => {
    const body = q.body.safeParse(req.body);
    if (!body.success) return reply.code(400).send(apiError('invalid_request', 'at most 20 entities, at least 1, each a valid entity'));
    const ents = body.data.entities;
    const s = session(false);
    const crowd = crowdReader();
    const deadline = opts.quickDeadlineMs ?? QUICK_DEADLINE_MS;
    const until = Date.now() + deadline - Math.min(QUICK_MARGIN_MS, deadline / 4); // a level that waits for the radar stops waiting here
    const results = ents.map((_, index) => ({ index, mint: null as string | null, level: null as Level | null }));
    const work = (async () => {
      // a cached verdict answers without RPC: a slow upstream never greys out cached chips
      const skip = new Set<number>();
      const oneOf = (e: EntityInput): string | null => {
        const l = e.kind === 'link' ? parseLink(e.url) : null;
        const one = e.kind === 'address' && !e.ocrVariants?.length ? e.value : l && 'address' in l ? l.address : null;
        return one && isBase58Pubkey(one) ? one : null;
      };
      crowd.preload(ents.flatMap((e) => oneOf(e) ?? [])); // one database read for the mints known up front
      await Promise.all(ents.map(async (e, i) => {
        const one = oneOf(e);
        if (!one) return;
        const level = await levelOf(s, crowd, one, true, until).catch(() => null);
        if (level) { results[i] = { index: i, mint: one, level }; skip.add(i); }
      }));
      const res = await run(ents, [], s, { enrich: false, allowTx: false, skip });
      crowd.preload(res.flatMap((x, i) => (skip.has(i) || x.type !== 'token' || x.candidates.length !== 1 ? [] : [x.candidates[0]!.address]))); // mints found by the lookup: one more read, only for those not asked yet
      await Promise.all(res.map(async (x, i) => {
        if (skip.has(i) || x.type !== 'token' || x.candidates.length !== 1) return;
        const mint = x.candidates[0]!.address;
        results[i]!.mint = mint; // known before the colour arrives
        results[i]!.level = await levelOf(s, crowd, mint, false, until).catch(() => null);
      }));
    })().catch((err) => app.log.warn({ errName: errName(err) }, 'resolve/quick failed'));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([work, new Promise((r) => { timer = setTimeout(r, opts.quickDeadlineMs ?? QUICK_DEADLINE_MS); })]);
    clearTimeout(timer);
    return reply.send(q.response.parse({ results: results.map((x) => ({ ...x })) }));
  });
}
