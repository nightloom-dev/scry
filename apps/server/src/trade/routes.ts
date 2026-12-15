import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { Address as AddressSchema, INSTALL_HEADER, routes, type Cluster, type Guard, type TxBundle, type UnsignedTx } from '@scry/shared';
import { address, isSolanaError, type Address, type Signature } from '@solana/kit';
import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { fail } from '../api/errors.js';
import { retryAfter, windowHit } from '../api/rate-limit.js';
import { sha256 } from '../auth/delete-me.js';
import type { AuthDeps } from '../auth/index.js';
import { CgError, type CgClient, type CgResult } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { PoolError, WSOL } from '../dex/damm-v2.js';
import { armIx, cancelIx, guardPda, guardProgramId, readGuard, updateIx, type GuardParams, type Idl } from '../guard/ix.js';
import { auditLog, drills, executions, tokenIndex, watches } from '../db/schema.js';
import { RPC_BUDGET_MS, timedRpc, type Rpc } from '../rpc/client.js';
import { confirmReceiptMemo } from '../receipts/receipts.js';
import { confirmTip, type SkrConfig } from '../skr/skr.js';
import { exitRoutes, settleExit } from './exit.js';
import { cancelIfClosed, FINISHED, rowOf as findRow } from './watches.js';
import { buyInstructions, bytesOf, floorQ64, loadMarket, quoteBuy, type Market, type PoolLookup } from './market.js';
import { JupiterError, swapTxProblem, type JupiterClient } from './jupiter.js';
import { simulateSwap, NETWORK_FEE_LAMPORTS } from './swapsim.js';
import { fillOf, lamportsUsd } from './fill.js';
import { FLOOR_PCT_NO_CANDLES, priceCheck } from './pricecheck.js';
import { readLpFlag } from '../xray/lpflag.js';
import { buildXray, fetchFastSources, sane } from '../xray/token.js';
import { FAST_PATH_BUDGET_MS } from '../xray/rules.config.js';
import { ata, createAtaIdempotent, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, unsignedV0 } from './tx.js';

/** Shorter than the life of the blockhash inside the quote (about 60 s from its block), so a fresh quote leaves time to sign in the wallet. */
export const QUOTE_TTL_MS = 30_000;
export const DEFAULT_SLIPPAGE_BPS = 100;
export const B_TRIGGER_BPS = 3000; // the spec default
export const CONFIRM_WAIT_MS = 20_000; // after this tx/confirm answers `pending` and the client retries (ADR-0015)
export const CONFIRM_POLL_MS = 1_000;
export const CONFIRM_GRACE_MS = 3_000; // after the polling window: one last call, and everything that follows a confirmation (about 23 s in all)
/** Quote quotas; each is a fixed window counted before any upstream call. Wallet and cluster: the mobile sheet re-quotes about once a minute and on each amount edit. */
export const QUOTES_PER_HOUR = 240;
export const QUOTES_PER_MINUTE = 20;
/** Per install token (one install may sign in with many wallets) and per client address. */
export const QUOTES_PER_INSTALL_HOUR = 480;
export const QUOTES_PER_INSTALL_MINUTE = 40;
export const QUOTES_PER_IP_HOUR = 1200;
/**
 * CoinGecko credits per scope per day. Each lookup that misses the cache charges 1 credit to the wallet (+cluster), install and
 * client-address counters before the upstream call; a scope at its cap gets cache-only answers (no 429). Bounded: credits per scope per
 * day, so one address spends at most 2400 of the 16 000 daily budget (15%) on this route. Not bounded: many addresses; `exit/prepare`
 * and `tx/confirm` still call CoinGecko; credits are spent before the mint is validated (an invalid mint costs a credit too).
 */
export const QUOTE_CG_PER_WALLET_DAY = 600;
export const QUOTE_CG_PER_INSTALL_DAY = 600;
export const QUOTE_CG_PER_IP_DAY = 2400;
const DAY_S = 86_400;
const HOUR_S = 3600;
const MINUTE_S = 60;
export const MAX_AMOUNT = (1n << 63n) - 1n; // watches.protected_amount is a signed bigint

export type TradeDeps = {
  db: PostgresJsDatabase;
  rpc: (cluster: Cluster) => Rpc;
  cg?: CgClient;
  idl: Idl;
  /** SCRY_GUARD_PROGRAM_ID; default is the address in the IDL. */
  programId?: string;
  findPool: PoolLookup;
  /** Jupiter Swap API client (needs JUPITER_API_KEY); absent = mainnet quotes answer 501. */
  jupiter?: JupiterClient;
  /** A real mainnet RPC is configured (hasMainnetRpc): mainnet buys are simulated on it; without it they answer 501, never an unsimulated transaction. */
  mainnetRpc?: boolean;
  now?: () => Date;
  confirmWaitMs?: number;
  /** Test override of CONFIRM_GRACE_MS. */
  confirmGraceMs?: number;
  confirmPollMs?: number;
  /** Test overrides of the exit limits (EXIT_DEADLINE_MS, EXIT_MAX_TXS in exit.ts). */
  exitDeadlineMs?: number;
  exitMaxTxs?: number;
  rpcBudgetMs?: number;
  /** ISO time of the worker heartbeat (null = none); GET /v1/guards reports it as `heartbeatAt`. */
  heartbeat?: () => Promise<string | null>;
  /** SKR config: needed for `tx/confirm` with purpose `tip` (absent = 503 skr_unavailable). */
  skr?: SkrConfig;
  /** The cluster of receipt memos (RECEIPT_CLUSTER; default mainnet): `tx/confirm` with purpose `receipt_memo` must name it. */
  receiptCluster?: Cluster;
};

const tx = (purpose: UnsignedTx['purpose'], b64: string, refId?: string): UnsignedTx => ({ purpose, tx: b64, description: { key: `tx.${purpose}`, params: {} }, ...(refId ? { refId } : {}) });
const bundle = (cluster: Cluster, transactions: UnsignedTx[]): TxBundle => ({ cluster, transactions });

/** Production pool lookup: the drill pool recorded for the mint, else env DEVNET_DAMM_POOLS. Devnet only. */
export const createFindPool = (db: PostgresJsDatabase, envPools: Record<string, string> = {}): PoolLookup => async (cluster, mint) => {
  if (cluster !== 'devnet') return null;
  const row = (await db.select({ pool: drills.drillPool }).from(drills).where(eq(drills.drillMint, mint)).limit(1))[0];
  return row?.pool ?? envPools[mint] ?? null;
};

/** The limiter's Redis and key prefix come from `deps.auth`, as for the other limited routes (and DELETE /v1/me's cleanup). */
export type QuoteLimit = Pick<AuthDeps, 'redis' | 'prefix'>;

export async function tradeRoutes(app: FastifyInstance, d: TradeDeps & { auth: preHandlerAsyncHookHandler; limit?: QuoteLimit }) {
  const now = d.now ?? (() => new Date());
  const programId = guardProgramId(d.idl, d.programId);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const ctxOf = async (m: Market, wallet: string) => {
    const owner = address(wallet);
    return { owner, mint: m.mint, tokenProgram: m.tokenProgram, tokenAccount: await ata(owner, m.mint, m.tokenProgram) };
  };
  const paramsOf = (m: Market, a: { stageB: boolean }, floorPct: number, protectedAmount: bigint): GuardParams => ({
    floorQ64: floorQ64(m, floorPct), stageB: a.stageB, bTriggerBps: a.stageB ? B_TRIGGER_BPS : 0, protectedAmount,
  });
  const audit = (wallet: string, action: string, data: Record<string, unknown>) => d.db.insert(auditLog).values({ wallet, action, data });
  const prepared = async (wallet: string, action: string, guardId: string) =>
    (await d.db.select({ data: auditLog.data }).from(auditLog)
      .where(and(eq(auditLog.wallet, wallet), eq(auditLog.action, action), sql`${auditLog.data}->>'guardId' = ${guardId}`))
      .orderBy(desc(auditLog.ts)).limit(1))[0]?.data as Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  const rowOf = (wallet: string, id: string, active: boolean) => findRow(d.db, wallet, id, active);
  const activeGuard = async (wallet: string, mint: string, cluster: Cluster) =>
    (await d.db.select({ id: watches.id }).from(watches)
      .where(and(eq(watches.wallet, wallet), eq(watches.mint, mint), eq(watches.cluster, cluster), notInArray(watches.status, [...FINISHED]))).limit(1)).length > 0;

  /** Only a pool we cannot trade (409) or an unreachable RPC (502) are upstream failures; anything else is a logged 500. */
  const upstreamFail = (e: unknown): { status: number; code: string; message: string } | null => {
    if (e instanceof PoolError) return { status: 409, code: 'pool_unsupported', message: e.message };
    const err = e as { name?: string };
    if (isSolanaError(e) || e instanceof TypeError || err.name === 'AbortError' || err.name === 'TimeoutError') return { status: 502, code: 'rpc_unavailable', message: 'could not read the chain' };
    return null;
  };
  const upstreamError = (req: FastifyRequest, reply: FastifyReply, e: unknown, what: string) => {
    const f = upstreamFail(e);
    if (!f) throw e;
    if (f.status === 502) req.log.warn({ errName: (e as { name?: string }).name }, `${what}: rpc failed`);
    return fail(reply, f.status, f.code, f.message);
  };
  const amountOf = (a: string | undefined): bigint | undefined | null => {
    if (a === undefined) return undefined;
    const x = BigInt(a);
    return x > 0n && x <= MAX_AMOUNT ? x : null;
  };

  /**
   * The quote route's CoinGecko view: a cache hit is free; a miss at governor level `exhausted` or with a scope at its daily credit cap is
   * not looked up (CgError budget, the caller treats it as unknown); otherwise 1 credit is charged to every scope, then the real call.
   * A Redis failure on a charge is kept in `st.fail` for the route to rethrow (the callers swallow lookup errors) and nothing is called upstream.
   */
  type QuoteCg = Pick<CgClient, 'get'>;
  const meteredCg = (redis: Redis, scopes: [key: string, cap: number][], st: { fail?: unknown }): QuoteCg | undefined => {
    const cg = d.cg;
    if (!cg) return undefined;
    return {
      get: async <T,>(path: string, query: Record<string, string | number | boolean | undefined>, opts: Parameters<CgClient['get']>[2]): Promise<CgResult<T>> => {
        const hit = opts.ttlSec > 0 && !opts.raw ? await cg.peek<T>(path, query, opts.ttlSec) : undefined;
        if (hit) return hit;
        const budget = () => new CgError('budget', 'quote credit cap or exhausted budget: cache only');
        if (cg.level() === 'exhausted') throw budget();
        try {
          for (const [key, cap] of scopes) if (await windowHit(redis, key, DAY_S) > cap) throw budget();
        } catch (e) {
          if (!(e instanceof CgError)) st.fail = e;
          throw budget();
        }
        return cg.get<T>(path, query, opts);
      },
    };
  };

  /** CoinGecko USD prices of wSOL and the token in one call; null when unknown (devnet tokens, no key, outage). */
  const refPrices = async (mint: string, cg: QuoteCg | undefined = d.cg): Promise<{ sol: number | null; token: number | null }> => {
    if (!cg) return { sol: null, token: null };
    try {
      const r = await cg.get<{ data?: { attributes?: { token_prices?: Record<string, string | null> } } }>(
        `/onchain/simple/networks/solana/token_price/${WSOL},${mint}`, {}, { ttlSec: CG_TTL.tokenPrice, priority: 1 });
      const p = r.data.data?.attributes?.token_prices ?? {};
      const n = (k: string) => (p[k] != null && Number(p[k]) > 0 ? Number(p[k]) : null);
      return { sol: n(WSOL), token: n(mint) };
    } catch { return { sol: null, token: null }; }
  };

  /** Fast X-Ray verdict level of a mint, null when it cannot be had inside the fast-path budget. Same CoinGecko cache keys as GET /v1/xray/token. */
  const verdictOf = async (mint: string, cg: QuoteCg | undefined = d.cg): Promise<'CLEAN' | 'CAUTION' | 'DANGER' | null> => {
    if (!cg) return null;
    try {
      const lpP = readLpFlag(d.cg, mint); // the feed's card, read beside the lookups (never rejects)
      const [i0, m0] = await fetchFastSources(cg, mint, FAST_PATH_BUDGET_MS);
      const [info, market] = [sane(i0), sane(m0)];
      const lp = await lpP;
      return info.status === 'fulfilled' ? buildXray(mint, info.value, market.status === 'fulfilled' ? market.value : undefined, undefined, { lp }).verdict.level : null;
    } catch { return null; }
  };

  const prepareCommon = (reply: FastifyReply, wallet: string | undefined, bodyWallet: string | undefined, cluster: Cluster, mainnetOk = false) => {
    if (bodyWallet !== undefined && bodyWallet !== wallet) return fail(reply, 403, 'wallet_mismatch', 'wallet does not match the token');
    // mainnet passes only when the caller sets `mainnetOk` (the quote route, with Jupiter and a mainnet RPC configured); guards/prepare and exit/prepare serve devnet only
    if (cluster === 'mainnet' && !mainnetOk) return fail(reply, 501, 'mainnet_unsupported', 'mainnet trading is not available yet');
    return null;
  };
  const armAudit = (guardId: string, mint: string, cluster: string, pool: string, floorPct: number, sensitivity: string) =>
    ({ guardId, mint, cluster, pool, dex: 'damm_v2', sensitivity, floorPct });

  // ---- POST /v1/trade/quote
  const rq = routes.tradeQuote;
  /** Mainnet buy through Jupiter: SOL in, the token out, from the user's wallet. */
  const mainnetQuote = async (req: FastifyRequest, reply: FastifyReply, b: z.infer<typeof rq.body>, cg: QuoteCg | undefined, st: { fail?: unknown }) => {
    // the guard program lives on devnet only: guards/prepare and exit/prepare answer 501 on mainnet; update and cancel act only on a stored guard, and guards are armed on devnet only
    if (b.arm) return fail(reply, 501, 'mainnet_unsupported', 'the guard is not available on mainnet: send arm null');
    const prices = await refPrices(b.mint, cg);
    if (st.fail) throw st.fail; // limiter failed closed: 500
    if (b.amount.unit === 'USD' && prices.sol === null) return fail(reply, 503, 'price_unavailable', 'SOL price unavailable for a USD amount');
    const lamports = BigInt(Math.round(b.amount.unit === 'SOL' ? b.amount.value * 1e9 : (b.amount.value / prices.sol!) * 1e9));
    if (lamports <= 0n || lamports > MAX_AMOUNT) return fail(reply, 400, 'bad_request', 'amount out of range');
    try {
      const rpc = d.rpc('mainnet');
      const [order, mintAccount, verdictLevel] = await Promise.all([
        d.jupiter!.build({ inputMint: WSOL, outputMint: b.mint, amount: lamports, taker: b.wallet, slippageBps: b.slippageBps ?? DEFAULT_SLIPPAGE_BPS }),
        timedRpc(rpc.getAccountInfo(address(b.mint), { encoding: 'base64' }), d.rpcBudgetMs ?? RPC_BUDGET_MS),
        verdictOf(b.mint, cg),
      ]);
      if (st.fail) throw st.fail;
      const mint = mintAccount.value;
      const mintData = mint ? bytesOf(mint.data as unknown as [string, string]) : null;
      // same answer as the devnet path gives for a mint it cannot use (PoolError -> 409 pool_unsupported)
      if (!mint || !mintData || (mint.owner !== TOKEN_PROGRAM && mint.owner !== TOKEN_2022_PROGRAM) || mintData.length < 82) return fail(reply, 409, 'pool_unsupported', 'not a token mint');
      const decimals = mintData[44]!;
      if (order.inputMint !== WSOL || order.outputMint !== b.mint || order.inAmount !== lamports.toString()) {
        req.log.warn('jupiter order does not match the request');
        return fail(reply, 502, 'swap_unavailable', 'swap route unavailable');
      }
      const out = BigInt(order.outAmount);
      const quotedOutUi = Number(out) / 10 ** decimals;
      const impactPct = order.priceImpactPct;
      const expectedOutUi = prices.sol && prices.token ? (Number(lamports) / 1e9 * prices.sol) / prices.token : null;
      const deviationBps = expectedOutUi ? ((expectedOutUi - quotedOutUi) / expectedOutUi) * 10_000 : null;
      // no pool to measure against: Jupiter's price impact stands in for the pool-share limit
      let { check, reasons } = priceCheck({ deviationBps, impactPct, poolSharePct: 0, verdictLevel });
      // a swap never reads as checked when the verdict was not obtained (refused by a cap or exhausted, upstream error, no client): at least WARN,
      // with its own reason (check.no_reference stays for a missing reference price)
      if (verdictLevel === null) {
        if (check === 'OK') check = 'WARN';
        reasons = [...reasons, { key: 'check.no_verdict', params: {} }];
      }
      const quoteId = `q_${randomUUID()}`;
      let txs: UnsignedTx[] | null = null;
      let feeLamports: bigint | null = null; // network fee + priority fee at the real limit + a readable System-transfer tip; /build states no route fee, so none is added
      if (check !== 'BLOCK') {
        const refuse = (problem: string) => {
          req.log.warn({ problem }, 'jupiter transaction refused'); // fixed words only: never an RPC or Jupiter body, URL or key
          return fail(reply, 502, 'swap_unavailable', 'swap transaction failed the safety check');
        };
        const problem = swapTxProblem(order.transaction, b.wallet);
        if (problem) return refuse(problem);
        // one simulation per quote; the transaction handed over differs from the simulated one by the compute unit limit only
        const sim = await simulateSwap(rpc, {
          tx: order.transaction, wallet: b.wallet, mint: b.mint, tokenProgram: mint.owner, inLamports: lamports, minOut: BigInt(order.minOut),
          priorityFee: order.priorityFee, writable: order.writable, lookups: order.lookups, budgetMs: d.rpcBudgetMs ?? RPC_BUDGET_MS,
        });
        if (!sim.ok) return refuse(sim.problem);
        let final: string;
        try { final = order.finalize(sim.consumed); } catch (e) { return refuse((e as Error).message); }
        const again = swapTxProblem(final, b.wallet);
        if (again) return refuse(again);
        txs = [tx('buy', final, quoteId)];
        feeLamports = NETWORK_FEE_LAMPORTS + order.finalPriorityFee(sim.consumed) + order.tipLamports;
      }
      return reply.send(rq.response.parse({
        quoteId, mint: b.mint, inLamports: lamports.toString(), outAmount: out.toString(), outDecimals: decimals,
        expectedOutUi, quotedOutUi, deviationBps: deviationBps === null ? null : Math.round(deviationBps), priceImpactPct: impactPct,
        refPriceUsd: prices.token, check, checkReasons: reasons,
        lossUsd: expectedOutUi && prices.token ? Math.max(0, expectedOutUi - quotedOutUi) * prices.token : null,
        verdictLevel, guardSupported: false, floorPct: null, bundle: txs && bundle('mainnet', txs), feeUsd: feeLamports === null ? null : lamportsUsd(feeLamports, prices.sol),
        expiresAt: new Date(now().getTime() + QUOTE_TTL_MS).toISOString(),
      }));
    } catch (e) {
      if (e instanceof JupiterError) {
        req.log.warn({ kind: e.kind }, 'trade quote: jupiter failed'); // kind only: never the key or the request
        if (e.kind === 'no_route') return fail(reply, 404, 'pool_not_found', 'no swap route for this token');
        return fail(reply, 502, 'swap_unavailable', 'swap route unavailable');
      }
      return upstreamError(req, reply, e, 'trade quote');
    }
  };
  app.post(rq.path, { preHandler: d.auth }, async (req, reply) => {
    const body = rq.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
    const b = body.data;
    const mainnet = b.cluster === 'mainnet' && !!d.jupiter && !!d.mainnetRpc;
    const bad = prepareCommon(reply, req.wallet, b.wallet, b.cluster, mainnet);
    if (bad) return bad;
    // all counters before any upstream call (Jupiter, CoinGecko, RPC); the first one over its limit answers, the rest are not counted
    if (!d.limit) return fail(reply, 503, 'unavailable', 'rate limiter unavailable'); // unreachable without auth (denyAll): never an open route
    const { redis } = d.limit;
    const pre = d.limit.prefix ?? 'scry:';
    const install = req.headers[INSTALL_HEADER];
    const ih = typeof install === 'string' && install.length > 0 ? sha256(install).slice(0, 32) : null; // the token is a credential: its hash names the key
    const wallet = `${b.cluster}:${req.wallet}`;
    // wallet first, address last: a request refused by an earlier counter must not drain the address bucket shared by everyone behind that address
    const counters: [key: string, limit: number, windowS: number][] = [
      [`${pre}rl:quote-min:${wallet}`, QUOTES_PER_MINUTE, MINUTE_S],
      [`${pre}rl:quote:${wallet}`, QUOTES_PER_HOUR, HOUR_S],
      ...(ih ? [[`${pre}rl:quote-install-min:${ih}`, QUOTES_PER_INSTALL_MINUTE, MINUTE_S], [`${pre}rl:quote-install:${ih}`, QUOTES_PER_INSTALL_HOUR, HOUR_S]] as typeof counters : []),
      [`${pre}rl:quote-ip:${req.ip}`, QUOTES_PER_IP_HOUR, HOUR_S],
    ];
    for (const [key, limit, windowS] of counters) {
      if (await windowHit(redis, key, windowS) > limit) {
        void reply.header('retry-after', String(await retryAfter(redis, key, windowS)));
        return fail(reply, 429, 'rate_limited', 'too many quotes');
      }
    }
    const st: { fail?: unknown } = {};
    const cg = meteredCg(redis, [
      [`${pre}rl:quote-cg:${wallet}`, QUOTE_CG_PER_WALLET_DAY],
      ...(ih ? [[`${pre}rl:quote-cg-install:${ih}`, QUOTE_CG_PER_INSTALL_DAY]] as [string, number][] : []), // no install header: no key is touched
      [`${pre}rl:quote-cg-ip:${req.ip}`, QUOTE_CG_PER_IP_DAY],
    ], st);
    if (mainnet) return mainnetQuote(req, reply, b, cg, st);
    const poolAddr = await d.findPool(b.cluster, b.mint);
    if (!poolAddr) return fail(reply, 404, 'pool_not_found', 'no pool for this token');
    // an arm transaction would fail on chain after the buy went through
    if (b.arm && (await activeGuard(b.wallet, b.mint, b.cluster))) return fail(reply, 409, 'guard_exists', 'this token already has an active guard');
    const rpc = d.rpc(b.cluster);
    const prices = await refPrices(b.mint, cg);
    if (st.fail) throw st.fail; // limiter failed closed: 500
    if (b.amount.unit === 'USD' && prices.sol === null) return fail(reply, 503, 'price_unavailable', 'SOL price unavailable for a USD amount');
    const lamports = BigInt(Math.round(b.amount.unit === 'SOL' ? b.amount.value * 1e9 : (b.amount.value / prices.sol!) * 1e9));
    if (lamports <= 0n) return fail(reply, 400, 'bad_request', 'amount too small');
    try {
      const m = await loadMarket(rpc, poolAddr, b.mint, b.wallet);
      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
      const q = await quoteBuy(rpc, m, b.wallet, lamports, blockhash);
      const quotedOutUi = Number(q.out) / 10 ** m.decimals;
      const solUi = Number(lamports) / 1e9;
      const expectedOutUi = prices.sol && prices.token ? (solUi * prices.sol) / prices.token : null;
      const deviationBps = expectedOutUi ? ((expectedOutUi - quotedOutUi) / expectedOutUi) * 10_000 : null;
      const { check, reasons } = priceCheck({
        deviationBps, impactPct: q.impactPct, poolSharePct: m.quoteReserve > 0n ? (Number(lamports) / Number(m.quoteReserve)) * 100 : 100, verdictLevel: null,
      });
      const quoteId = `q_${randomUUID()}`;
      const floorPct = b.arm ? (b.arm.floorPct ?? FLOOR_PCT_NO_CANDLES) : null;
      let txs: UnsignedTx[] | null = null;
      if (check !== 'BLOCK') {
        const slip = BigInt(10_000 - (b.slippageBps ?? DEFAULT_SLIPPAGE_BPS));
        txs = [tx('buy', unsignedV0(address(b.wallet), blockhash, await buyInstructions(m, b.wallet, lamports, (q.out * slip) / 10_000n)), quoteId)];
        if (b.arm) {
          const c = await ctxOf(m, b.wallet);
          const p = paramsOf(m, b.arm, floorPct!, q.out);
          const guard = await guardPda(programId, c.owner, m.mint);
          const ixs = [
            createAtaIdempotent(c.owner, c.tokenAccount, c.owner, m.mint, m.tokenProgram),
            await armIx(d.idl, programId, { ...c, quoteMint: WSOL, pool: m.pool, quoteVault: m.quoteVault }, p),
          ];
          txs.push(tx('arm', unsignedV0(c.owner, blockhash, ixs), guard));
          await audit(b.wallet, 'guard.arm.prepare', armAudit(guard, b.mint, b.cluster, poolAddr, floorPct!, b.arm.sensitivity));
        }
      }
      return reply.send(rq.response.parse({
        quoteId, mint: b.mint, inLamports: lamports.toString(), outAmount: q.out.toString(), outDecimals: m.decimals,
        expectedOutUi, quotedOutUi, deviationBps: deviationBps === null ? null : Math.round(deviationBps), priceImpactPct: q.impactPct,
        refPriceUsd: prices.token, check, checkReasons: reasons,
        lossUsd: expectedOutUi && prices.token ? Math.max(0, expectedOutUi - quotedOutUi) * prices.token : null,
        verdictLevel: null, // the devnet pool quote carries no X-Ray verdict; the mainnet quote fills it
        guardSupported: true, floorPct, bundle: txs && bundle(b.cluster, txs),
        feeUsd: txs ? lamportsUsd(NETWORK_FEE_LAMPORTS * BigInt(txs.length), prices.sol) : null, // our devnet transactions carry no priority fee
        expiresAt: new Date(now().getTime() + QUOTE_TTL_MS).toISOString(),
      }));
    } catch (e) {
      return upstreamError(req, reply, e, 'trade quote');
    }
  });

  // ---- POST /v1/exit/prepare
  await exitRoutes(app, d, {
    upstreamFail, upstreamError, common: prepareCommon, slippageBps: DEFAULT_SLIPPAGE_BPS,
    solPriceUsd: async (mint) => (await refPrices(mint)).sol,
  });

  // ---- POST /v1/guards/prepare
  const rp = routes.guardPrepare;
  app.post(rp.path, { preHandler: d.auth }, async (req, reply) => {
    const body = rp.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
    const b = body.data;
    const bad = prepareCommon(reply, req.wallet, b.wallet, b.cluster);
    if (bad) return bad;
    const amount = amountOf(b.amount);
    if (amount === null) return fail(reply, 400, 'bad_request', 'amount must be between 1 and 2^63-1');
    const poolAddr = await d.findPool(b.cluster, b.mint);
    if (!poolAddr) return fail(reply, 404, 'pool_not_found', 'no pool for this token');
    if (await activeGuard(b.wallet, b.mint, b.cluster)) return fail(reply, 409, 'guard_exists', 'this token already has an active guard');
    try {
      const rpc = d.rpc(b.cluster);
      const m = await loadMarket(rpc, poolAddr, b.mint, b.wallet);
      const protectedAmount = amount ?? m.userBalance;
      if (protectedAmount <= 0n || protectedAmount > MAX_AMOUNT) return fail(reply, 400, 'nothing_to_protect', 'no balance to protect');
      const floorPct = b.params.floorPct ?? FLOOR_PCT_NO_CANDLES;
      const c = await ctxOf(m, b.wallet);
      const guard = await guardPda(programId, c.owner, m.mint);
      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
      const ixs = [
        createAtaIdempotent(c.owner, c.tokenAccount, c.owner, m.mint, m.tokenProgram),
        await armIx(d.idl, programId, { ...c, quoteMint: WSOL, pool: m.pool, quoteVault: m.quoteVault }, paramsOf(m, b.params, floorPct, protectedAmount)),
      ];
      await audit(b.wallet, 'guard.arm.prepare', armAudit(guard, b.mint, b.cluster, poolAddr, floorPct, b.params.sensitivity));
      return reply.send(rp.response.parse({ bundle: bundle(b.cluster, [tx('arm', unsignedV0(c.owner, blockhash, ixs), guard)]), floorPct }));
    } catch (e) {
      return upstreamError(req, reply, e, 'guard prepare');
    }
  });

  // ---- POST /v1/guards/:id/update/prepare
  const ru = routes.guardUpdatePrepare;
  app.post<{ Params: { id: string } }>(ru.path, { preHandler: d.auth }, async (req, reply) => {
    const body = ru.body.safeParse(req.body);
    if (!body.success || !AddressSchema.safeParse(req.params.id).success) return fail(reply, 400, 'bad_request', 'invalid request');
    const amount = amountOf(body.data.amount);
    if (amount === null) return fail(reply, 400, 'bad_request', 'amount must be between 1 and 2^63-1');
    const row = await rowOf(req.wallet!, req.params.id, true);
    if (!row) return fail(reply, 404, 'guard_not_found', 'guard not found');
    if (!row.pool) return fail(reply, 409, 'guard_no_pool', 'this guard has no pool');
    try {
      const rpc = d.rpc(row.cluster as Cluster);
      const m = await loadMarket(rpc, row.pool, row.mint, row.wallet);
      const protectedAmount = amount ?? row.protectedAmount ?? m.userBalance;
      const floorPct = body.data.params.floorPct ?? FLOOR_PCT_NO_CANDLES;
      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
      const c = await ctxOf(m, row.wallet);
      const ix = await updateIx(d.idl, programId, c, paramsOf(m, body.data.params, floorPct, protectedAmount));
      await audit(row.wallet, 'guard.update.prepare', { guardId: req.params.id, sensitivity: body.data.params.sensitivity, floorPct });
      return reply.send(ru.response.parse({ bundle: bundle(row.cluster as Cluster, [tx('update', unsignedV0(c.owner, blockhash, [ix]), req.params.id)]), floorPct }));
    } catch (e) {
      return upstreamError(req, reply, e, 'guard update prepare');
    }
  });

  // ---- POST /v1/guards/:id/cancel/prepare
  const rc = routes.guardCancelPrepare;
  app.post<{ Params: { id: string } }>(rc.path, { preHandler: d.auth }, async (req, reply) => {
    if (!AddressSchema.safeParse(req.params.id).success) return fail(reply, 400, 'bad_request', 'invalid guard id');
    const row = await rowOf(req.wallet!, req.params.id, true);
    if (!row) return fail(reply, 404, 'guard_not_found', 'guard not found');
    try {
      const rpc = d.rpc(row.cluster as Cluster);
      const mintAcc = (await rpc.getAccountInfo(address(row.mint), { encoding: 'base64' }).send()).value;
      if (!mintAcc) throw new PoolError('mint account missing');
      const owner = address(row.wallet);
      const mint = address(row.mint);
      const tokenProgram = mintAcc.owner as Address;
      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
      const ix = await cancelIx(d.idl, programId, { owner, mint, tokenProgram, tokenAccount: await ata(owner, mint, tokenProgram) });
      return reply.send(rc.response.parse({ bundle: bundle(row.cluster as Cluster, [tx('cancel', unsignedV0(owner, blockhash, [ix]), req.params.id)]) }));
    } catch (e) {
      return upstreamError(req, reply, e, 'guard cancel prepare');
    }
  });

  // ---- GET /v1/guards
  const rg = routes.guards;
  app.get(rg.path, { preHandler: d.auth }, async (req, reply) => {
    const q = rg.query.safeParse(req.query);
    if (!q.success) return fail(reply, 400, 'bad_request', 'invalid query');
    const rows = await d.db.select({
      w: watches,
      // a drill token is made on devnet and never reaches the token index: its name is in the drill's own row
      symbol: sql<string | null>`coalesce(${tokenIndex.symbol}, (select ${drills.result}->>'symbol' from ${drills} where ${drills.drillMint} = ${watches.mint} limit 1))`,
      executedTx: sql<string | null>`(select signature from ${executions} where ${executions.watchId} = ${watches.id} and ${executions.status} = 'confirmed' order by ${executions.id} limit 1)`,
    }).from(watches).leftJoin(tokenIndex, eq(tokenIndex.mint, watches.mint))
      .where(and(eq(watches.wallet, req.wallet!), eq(watches.cluster, q.data.cluster), inArray(watches.mode, ['auto', 'call_only'])))
      .orderBy(desc(watches.armedAt));
    const guards: Guard[] = rows.map(({ w, symbol, executedTx }) => ({
      id: w.guardPda ?? w.id, mint: w.mint, symbol: symbol ?? null, logoUrl: null, pool: w.pool, dex: w.dex as Guard['dex'], cluster: w.cluster as Cluster,
      status: w.status, params: { floorPct: w.floorPct ?? FLOOR_PCT_NO_CANDLES, stageB: w.stageB, sensitivity: w.sensitivity as Guard['params']['sensitivity'] },
      protectedAmount: (w.protectedAmount ?? 0n).toString(), armedAt: (w.armedAt ?? new Date(0)).toISOString(),
      executedTx: w.status === 'EXECUTED' ? executedTx : null, savedUsd: null,
    }));
    return reply.send(rg.response.parse({ guards, heartbeatAt: (await d.heartbeat?.().catch(() => null)) ?? null }));
  });

  // ---- POST /v1/tx/confirm
  // The chain is the source of truth: after the signature confirms, the Guard account decides what is stored. The client's
  // `purpose` and `refId` only say which account to read; they are never trusted for values or ownership.
  const rt = routes.txConfirm;
  app.post(rt.path, { preHandler: d.auth }, async (req, reply) => {
    const body = rt.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
    const { signature, purpose, refId, cluster } = body.data;
    const stateful = purpose === 'arm' || purpose === 'update' || purpose === 'cancel';
    const wallet = req.wallet!;
    if (stateful && (!refId || !AddressSchema.safeParse(refId).success)) return fail(reply, 400, 'bad_request', `refId (a guard address) is required for ${purpose}`);
    if (purpose === 'tip') {
      if (!d.skr) return fail(reply, 503, 'skr_unavailable', 'SKR is not configured');
      if (!refId) return fail(reply, 400, 'bad_request', 'refId (the flag id) is required for tip');
      if (cluster !== d.skr.cluster) return fail(reply, 409, 'cluster_mismatch', 'cluster does not match the SKR cluster');
    }
    if (purpose === 'receipt_memo') {
      if (!refId) return fail(reply, 400, 'bad_request', 'refId (the receipt hash) is required for receipt_memo');
      if (cluster !== (d.receiptCluster ?? 'mainnet')) return fail(reply, 400, 'bad_request', 'cluster does not match the receipt cluster');
    }
    const guardId = refId!;
    let done = false; // this exact (wallet, guard, signature) was already recorded: a repeat is a plain 200
    let prep: Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    let row: Awaited<ReturnType<typeof rowOf>>;
    if (stateful) {
      row = await rowOf(wallet, guardId, false);
      if (purpose === 'arm') {
        // newest row of this guard may be a later re-arm: look the signature up among all rows of the guard
        done = (await d.db.select({ id: watches.id }).from(watches).where(and(eq(watches.wallet, wallet), eq(watches.guardPda, guardId), eq(watches.armedSignature, signature))).limit(1)).length > 0;
      }
      if (purpose !== 'cancel' && !done) prep = await prepared(wallet, `guard.${purpose}.prepare`, guardId);
      if (!(purpose === 'arm' ? prep || done : row)) return fail(reply, 404, 'unknown_ref', 'unknown refId');
      // the prepared record (or the stored row) names the cluster; a request for another one is refused before any RPC call
      if (!done && (purpose === 'arm' ? prep!.cluster : row!.cluster) !== cluster) return fail(reply, 409, 'cluster_mismatch', 'cluster does not match the prepared guard');
    }
    const rpc = d.rpc(cluster);
    const deadline = Date.now() + (d.confirmWaitMs ?? CONFIRM_WAIT_MS); // polling stops here
    // one overall limit for every purpose: each call gets the per-call budget, never more than what is left until it
    const until = deadline + (d.confirmGraceMs ?? CONFIRM_GRACE_MS);
    const timed = <T,>(call: { send(): Promise<T> }): Promise<T> => timedRpc(call, d.rpcBudgetMs ?? RPC_BUDGET_MS, until - Date.now());
    let status: 'confirmed' | 'failed' | 'pending';
    let account: { owner: string; bytes: Uint8Array } | null = null;
    let slot: bigint | undefined;
    try {
      for (;;) {
        const v = (await timed(rpc.getSignatureStatuses([signature as Signature]))).value[0];
        if (v?.err) { status = 'failed'; break; }
        if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) { status = 'confirmed'; slot = v.slot; break; }
        if (Date.now() >= deadline) { status = 'pending'; break; }
        await sleep(d.confirmPollMs ?? CONFIRM_POLL_MS);
      }
      if (status === 'confirmed' && stateful && !done) {
        // pinned to the slot the signature confirmed in: a lagging node must not show a guard that a confirmed cancel closed
        const a = (await timed(rpc.getAccountInfo(address(guardId), { encoding: 'base64', minContextSlot: slot }))).value;
        if (a) account = { owner: a.owner, bytes: bytesOf(a.data as unknown as [string, string]) };
      }
    } catch (e) {
      return upstreamError(req, reply, e, 'tx confirm');
    }
    if (purpose === 'tip' && status === 'confirmed') {
      try {
        const r = await confirmTip({ db: d.db, rpc, cfg: d.skr!, timed }, wallet, signature, refId!);
        if (r === 'pending') status = 'pending';
        else if (r) return fail(reply, r.status, r.code, r.message);
      } catch (e) {
        return upstreamError(req, reply, e, 'tip confirm');
      }
    }
    if (purpose === 'receipt_memo' && status === 'confirmed') {
      try {
        const r = await confirmReceiptMemo({ db: d.db, rpc, timed }, wallet, signature, refId!);
        if (r === 'pending') status = 'pending';
        else if (r) return fail(reply, r.status, r.code, r.message);
      } catch (e) {
        return upstreamError(req, reply, e, 'receipt memo confirm');
      }
    }
    // a confirmed buy: what the wallet really received, read from the transaction itself (the one extra call)
    // the SOL price is the quote's own cached one (refPrices(mint)); it may not take the route past its deadline `until`
    const priceBy = (mint: string) => new Promise<number | null>((ok) => {
      const t = setTimeout(() => ok(null), Math.max(0, until - Date.now()));
      refPrices(mint).then((p) => ok(p.sol), () => ok(null)).finally(() => clearTimeout(t));
    });
    const fill = status === 'confirmed' && purpose === 'buy' ? await fillOf(rpc, signature, wallet, priceBy, timed) : undefined;
    const answer = () => reply.send(rt.response.parse({ status, refId: refId ?? null, ...(fill === undefined ? {} : { fill }) }));
    if (status === 'confirmed' && purpose === 'exit' && refId) {
      try {
        const settled = await settleExit(d, { wallet, refId, signature, slot, cluster, timed });
        if (settled === 'unknown') return fail(reply, 404, 'unknown_ref', 'unknown refId');
        if (settled === 'cluster') return fail(reply, 409, 'cluster_mismatch', 'cluster does not match the prepared guard');
      } catch (e) {
        return upstreamError(req, reply, e, 'tx confirm exit');
      }
    }
    if (status !== 'confirmed' || !stateful || done) return answer();

    const guard = account && account.owner === programId ? readGuard(d.idl, account.bytes) : null;
    if (purpose === 'cancel') {
      // closed account = cancelled; a live account means this (possibly stale) signature is not what the chain holds now
      await cancelIfClosed(d.db, row!, !!account);
      return answer();
    }
    const wantMint = purpose === 'arm' ? prep!.mint : row?.mint;
    if (!guard || guard.owner !== wallet || guard.mint !== wantMint) {
      return fail(reply, 409, 'guard_account_mismatch', 'the guard account on chain does not match this wallet and token');
    }
    const onChain = { floorQ64: guard.floorQ64.toString(), stageB: guard.stageB, bTriggerBps: guard.bTriggerBps, protectedAmount: guard.protectedAmount };
    if (purpose === 'arm') {
      const vals = { ...onChain, wallet, mint: guard.mint, pool: guard.pool, dex: 'damm_v2', cluster: prep!.cluster as string, mode: 'auto' as const, sensitivity: prep!.sensitivity as string,
        status: 'ARMED' as const, guardPda: guardId, armedSignature: signature, floorPct: prep!.floorPct as number, armedAt: now() };
      await d.db.insert(watches).values(vals).onConflictDoUpdate({
        target: [watches.wallet, watches.mint, watches.cluster], targetWhere: sql`${watches.status} not in ('EXECUTED', 'CANCELLED')`,
        set: { ...onChain, pool: guard.pool, guardPda: guardId, sensitivity: vals.sensitivity, floorPct: vals.floorPct, status: 'ARMED', mode: 'auto', armedSignature: signature, armedAt: vals.armedAt },
      });
    } else {
      await d.db.update(watches).set({ ...onChain, ...(prep ? { sensitivity: prep.sensitivity, floorPct: prep.floorPct } : {}) })
        .where(and(eq(watches.guardPda, guardId), eq(watches.wallet, wallet), notInArray(watches.status, [...FINISHED])));
    }
    return answer();
  });
}
