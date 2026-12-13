// GET /v1/xray/wallet/:address?token=&postTs= (SPEC 5.6): Shiller X-Ray and Post-Time Alignment.
import { Address, routes, type Fact, type XrayWalletResponse } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { fail, within } from '../api/errors.js';
import { CgError, DAY_MS, type CgClient } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { EP, NET } from './endpoints.js';
import { attrsOf, iso, r1, supplyOf } from './parse.js';
import { WALLET, WALLET_BUDGET_MS, WALLET_FREE_TRANSFERS_MAX } from './rules.config.js';
import { ref, type Got, type Slot, type SrcRef } from './sink.js';
import { calledMints, counterparties, creatorsAmong, firstSolIn, inputsComplete, pastCalls, pnl30d, recentTrades, recordCall, viewerBlock, walletVerdict, withoutLegs } from './wallet.extra.js';
import { parseBalances, parsePnl, parseSwaps, parseTransferRows, parseTransfers, parseWalletTrades, type WTrade } from './wallet.parse.js';

const minute = (ms: number) => Math.floor(ms / 60_000) * 60; // unix seconds, rounded down to the minute: keeps cache keys stable

/**
 * Post-Time Alignment from the trades in the window [postTs - 24 h, now] (SPEC 5.6 p.4).
 * Null when a figure it needs is unknown: a trade without an amount, or a supply that is missing or does not fit the amounts.
 */
export function align(trades: WTrade[], postMs: number, nowMs: number, supply: number | null): XrayWalletResponse['alignment'] {
  const from = Math.max(postMs - WALLET.postLookbackSec * 1000, nowMs - WALLET.windowDays * DAY_MS);
  const inWin = trades.filter((t) => t.at !== null && t.at >= from && t.at <= nowMs);
  if (inWin.some((t) => t.amount === null)) return null;
  const buys = inWin.filter((t) => t.kind === 'buy').sort((a, b) => a.at! - b.at!);
  const sells = inWin.filter((t) => t.kind === 'sell');
  const bought = buys.reduce((a, t) => a + t.amount!, 0);
  if (buys.length && (supply === null || supply <= 0 || bought <= 0 || bought / supply > 1)) return null; // amounts and supply not comparable: do not guess
  const after = sells.filter((t) => t.at! >= postMs);
  const sellingNow = sells.some((t) => t.at! >= nowMs - WALLET.sellingNowSec * 1000);
  const base = { postTs: iso(postMs), sellsAfterPost: after.length, sellingNow };
  if (!buys.length) return { ...base, firstBuyOffsetSec: null, supplySharePct: 0, sellsAfterPostPct: 0, headline: { key: 'alignment.no_buy', params: {} } };
  const offset = Math.round((buys[0]!.at! - postMs) / 1000);
  const pct = r1((bought / supply!) * 100);
  return {
    ...base, firstBuyOffsetSec: offset, supplySharePct: pct,
    sellsAfterPostPct: Math.round((after.reduce((a, t) => a + t.amount!, 0) / bought) * 100),
    headline: { key: offset < 0 ? 'alignment.bought_before_post' : 'alignment.bought_after_post', params: { pct, min: Math.round(Math.abs(offset) / 60) } },
  };
}

export async function xrayWalletRoutes(app: FastifyInstance, opts: { cg?: CgClient; auth: preHandlerAsyncHookHandler; budgetMs?: number; now?: () => number; db?: PostgresJsDatabase }) {
  const r = routes.xrayWallet;
  app.get<{ Params: { address: string } }>(r.path, { preHandler: opts.auth }, async (req, reply) => {
    const w = Address.safeParse(req.params.address);
    const q = r.query.safeParse(req.query);
    if (!w.success) return fail(reply, 400, 'invalid_address', 'address is not valid');
    if (!q.success) return fail(reply, 400, 'invalid_query', 'invalid query');
    const cg = opts.cg;
    if (!cg) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    const nowMs = (opts.now ?? Date.now)();
    const postMs = q.data.postTs ? Date.parse(q.data.postTs) : null;
    if (postMs !== null && (postMs > nowMs + WALLET.futureSkewMs || postMs < nowMs - WALLET.windowDays * DAY_MS)) {
      return fail(reply, 400, 'invalid_query', 'postTs must be within the last 30 days');
    }
    const token = q.data.token;
    const ms = opts.budgetMs ?? WALLET_BUDGET_MS;
    const late = () => new CgError('timeout', `wallet budget ${ms} ms`);
    let noKey = false; // the client refuses every call without COINGECKO_API_KEY
    const get = <T>(path: string, query: Record<string, string | number>, ttlSec: number, parse: (d: unknown) => T | null): Promise<Got<T> | 'failed'> =>
      within(cg.get(path, query, { ttlSec, priority: 1 }), ms, late).then((x) => { const v = parse(x.data); return v === null ? 'failed' as const : { v, at: x.fetchedAt }; },
        (e: unknown) => { noKey ||= e instanceof CgError && e.code === 'config'; return 'failed' as const; });
    const to = minute(nowMs);
    const from30 = to - WALLET.windowDays * 86_400;
    const wp = `${NET}/wallets/${w.data}`;
    // one trades call over the 30 days serves the free-token check and the alignment window [postTs - 24 h, now] (filtered in align)
    // ADR-0024 reads, in the same round: all swaps and all transfers of the 30 days (one page each), and the viewer's balances
    const viewer = q.data.viewer;
    const [pnl, bal, trades, transfers, supply, swapsGot, xfersGot, viewerBal] = await Promise.all([
      get(`/onchain/wallets/${w.data}/pnl`, { networks: 'solana' }, CG_TTL.wallet, parsePnl),
      get(`/onchain/wallets/${w.data}/balances`, { networks: 'solana' }, CG_TTL.wallet, parseBalances),
      token ? get(`${wp}/trades`, { from: from30, to, token }, CG_TTL.wallet, (d) => parseWalletTrades(d, token)) : undefined,
      token ? get(`${wp}/transfers`, { direction: 'in', token, from: from30, to }, CG_TTL.wallet, parseTransfers) : undefined,
      token && postMs !== null ? get(`${NET}/tokens/${token}`, { include: 'top_pools' }, CG_TTL.tokenMarket, (d) => attrsOf(d)) : undefined,
      get(`${wp}/trades`, { from: from30, to }, CG_TTL.wallet, parseSwaps),
      get(`${wp}/transfers`, { from: from30, to }, CG_TTL.wallet, (d) => parseTransferRows(d, w.data)),
      viewer ? get(`/onchain/wallets/${viewer}/balances`, { networks: 'solana' }, CG_TTL.wallet, parseBalances) : undefined,
    ]);
    if (pnl === 'failed' && noKey) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    if (pnl === 'failed') return fail(reply, 502, 'upstream_unavailable', 'market data unavailable');
    const sources: SrcRef[] = ref(EP.walletPnl, pnl.at);
    const facts: Fact[] = [];
    const sections = new Set<string>();
    const incomplete = (section: string) => {
      if (sections.has(section)) return; // one fact per section
      sections.add(section);
      facts.push({ rule: 'SX_PARTIAL', severity: 'info', group: 'context', title: { key: 'fact.data_incomplete', params: { section } }, sources: ref(EP.walletPnl, pnl.at) });
    };
    const take = <T>(s: Slot<T>, endpoint: string, section: string): Got<T> | null => {
      if (s === 'failed') incomplete(section);
      if (s === undefined || s === 'failed') return null;
      sources.push(...ref(endpoint, s.at));
      return s;
    };
    const balances = take(bal, EP.walletBalances, 'balances');
    const p = pnl.v;
    const sold = p.tokens.filter((t) => (t.sells ?? 0) > 0 || (t.sell ?? 0) > 0);
    const winners = [...p.tokens].filter((t) => (t.realized ?? 0) > 0).sort((a, b) => b.realized! - a.realized!).slice(0, WALLET.topN);
    const losers = [...p.tokens].filter((t) => (t.realized ?? 0) < 0).sort((a, b) => a.realized! - b.realized!).slice(0, WALLET.topN);
    const pnlRow = (t: (typeof p.tokens)[number]) => ({ mint: t.mint, symbol: t.symbol, realizedPnlUsd: t.realized! });
    const unpriced = (balances?.v ?? []).filter((b) => b.unpriced).map((b) => ({ mint: b.mint, symbol: b.symbol, amount: b.amount ?? 0 }));
    if (unpriced.length) facts.push({ rule: 'SX_UNPRICED', severity: 'info', group: 'context', title: { key: 'fact.unpriced_assets', params: { count: unpriced.length } }, sources: ref(EP.walletBalances, balances!.at) });

    // "Sells more than bought" needs only the pnl document; an unknown buy amount is unknown, not zero
    const stat = token ? p.tokens.find((t) => t.mint === token) : undefined;
    const oversold = !!stat && stat.buy !== null && stat.sell !== null && stat.sell > 0 && stat.sell > WALLET.freeBoughtRatio * stat.buy;
    if (oversold) {
      facts.push({
        rule: 'SX_FREE', severity: 'warn', group: 'flow', sources: ref(EP.walletPnl, pnl.at),
        title: { key: 'fact.sold_more_than_bought', params: stat!.buy! > 0 ? { ratio: r1(stat!.sell! / stat!.buy!) } : {} },
      });
    } else if (stat && (stat.buy === null || stat.sell === null)) incomplete('token');

    let tokenOut: XrayWalletResponse['token'] = null;
    const tr = take(trades, EP.walletTrades, 'token');
    const tf = take(transfers, EP.walletTransfers, 'token');
    if (token && tr && tf) {
      const seen = new Set(tr.v.map((t) => t.hash));
      const free = tf.v.filter((t) => !seen.has(t.hash)).sort((a, b) => b.at - a.at);
      if (free.length) {
        facts.push({
          rule: 'SX_FREE_IN', severity: 'warn', group: 'flow', title: { key: 'fact.free_transfers', params: { count: free.length, days: WALLET.windowDays } },
          sources: ref(EP.walletTransfers, tf.at), actors: [...new Set(free.map((t) => t.from))].slice(0, 3).map((a) => ({ address: a, role: 'unknown' as const })),
        });
      }
      tokenOut = {
        mint: token, freeReceived: oversold || free.length > 0, windowDays: WALLET.windowDays,
        freeTransfers: free.slice(0, WALLET_FREE_TRANSFERS_MAX).map((t) => ({ from: t.from, amount: t.amount, txHash: t.hash, at: iso(t.at) })),
      };
    } else if (token && oversold) tokenOut = { mint: token, freeReceived: true, windowDays: WALLET.windowDays, freeTransfers: [] };

    let alignment: XrayWalletResponse['alignment'] = null;
    if (token && postMs !== null && tr) {
      const sa = take(supply, EP.market, 'alignment');
      if (sa) {
        alignment = align(tr.v, postMs, nowMs, supplyOf(sa.v));
        if (!alignment) incomplete('alignment');
        else if (alignment.sellingNow) facts.push({ rule: 'PTA_SELLING', severity: 'warn', group: 'flow', title: { key: 'fact.selling_now', params: {} }, sources: ref(EP.walletTrades, tr.at) });
      }
    } else if (token && postMs !== null) incomplete('alignment');
    // ---- ADR-0024 fields: each one is left out or null when its input did not arrive ----
    const arrived = <T>(g: Slot<T>, endpoint: string): Got<T> | null => {
      if (g === undefined || g === 'failed') return null;
      if (!sources.some((x) => x.endpoint === endpoint && x.fetchedAt === g.at)) sources.push(...ref(endpoint, g.at));
      return g;
    };
    const swaps = arrived(swapsGot, EP.walletTrades);
    const xfers = arrived(xfersGot, EP.walletTransfers);
    const db = opts.db;
    const guarded = async <T>(f: () => Promise<T>): Promise<T | null> => { try { return await within(f(), ms); } catch { return null; } };
    // A call is a request whose alignment found a buy before the post; the database steps are independent and share one deadline (they run together)
    const callNow = token && postMs !== null && alignment && alignment.firstBuyOffsetSec !== null && alignment.firstBuyOffsetSec < 0 ? { token, postMs } : null;
    const swapRows = swaps?.v.rows ?? null;
    const swapsComplete = !!swaps && !swaps.v.more;
    const first = xfers ? firstSolIn(xfers.v.rows, !xfers.v.more, swapRows, swapsComplete) : null;
    const nonLeg = xfers ? (swapRows ? withoutLegs(xfers.v.rows, swapRows) : xfers.v.rows) : null;
    const [recorded, read, known] = await Promise.all([
      db && callNow ? guarded(() => recordCall(db, w.data, callNow.token, callNow.postMs)) : null,
      db ? guarded(() => calledMints(db, w.data)) : null,
      db && nonLeg ? guarded(() => creatorsAmong(db, [...new Set([...counterparties(nonLeg, w.data), ...(first ? [first.from] : [])])])) : null,
    ]);
    const mints = read && [...new Set([...read, ...(recorded && callNow ? [callNow.token] : [])])]; // the read may have run before the write
    const symbols = new Map<string, string | null>([...p.tokens.map((t): [string, string | null] => [t.mint, t.symbol]), ...(balances?.v ?? []).map((b): [string, string | null] => [b.mint, b.symbol])]);
    const totalBought = new Map(p.tokens.map((t): [string, number | null] => [t.mint, t.buy]));
    const pnl30 = swaps ? pnl30d(swaps.v.rows, swapsComplete, totalBought) : null;
    // rug links: a count found in a cut page is a lower bound that is still true; nothing found in a cut page is unknown, not zero
    const rugCount = nonLeg && known ? nonLeg.filter((t) => { const o = counterparties([t], w.data)[0]; return !!o && known.rug.has(o); }).length : null;
    const rugTransfers = rugCount === null ? null : rugCount === 0 && xfers!.v.more ? null : rugCount;
    // the funder is named only when the creator lookup worked; a sender that is no creator is `unknown` (an exchange cannot be told from a wallet)
    const fundedBy: XrayWalletResponse['fundedBy'] = first && known ? { address: first.from, kind: known.creators.has(first.from) ? 'deployer' : 'unknown', label: null, at: iso(first.at) } : undefined;
    // free tokens for the verdict: the pnl document alone, or a transfer of the token that is neither a trade of it nor the leg of any swap
    const legHashes = new Set((swapRows ?? []).flatMap((x) => (x.hash ? [x.hash] : [])));
    const freeChecked = !token || oversold || (!!tr && !!tf && swapsComplete);
    const freeForVerdict = !!token && (oversold || (!!tr && !!tf && swapsComplete && tf.v.some((t) => !new Set(tr.v.map((x) => x.hash)).has(t.hash) && !legHashes.has(t.hash))));
    const viewerGot = arrived(viewerBal, EP.walletBalances);
    const body: XrayWalletResponse = {
      address: w.data, realizedPnlUsd: p.realized, unrealizedPnlUsd: p.unrealized,
      profitableShare: sold.length ? Math.round((sold.filter((t) => (t.realized ?? 0) > 0).length / sold.length) * 100) / 100 : null,
      topWinners: winners.map(pnlRow), topLosers: losers.map(pnlRow), unpriced, token: tokenOut, alignment, facts,
      computedBy: 'SCRY', dataAsOf: sources.map((s) => s.fetchedAt).sort()[0]!, sources,
      pnl30d: pnl30, rugDeployerTransfers: rugTransfers, pastCalls: pastCalls(mints, balances?.v ?? null),
      ...(fundedBy ? { fundedBy } : {}),
      ...(swaps ? { recentTrades: recentTrades(swaps.v.rows, w.data, symbols) } : {}),
      ...(viewer && viewerGot && balances ? { viewer: viewerBlock(balances.v, viewerGot.v, mints) } : {}),
      verdict: swaps || xfers ? walletVerdict({
        calls: mints?.length ?? null, trades30d: swaps ? swaps.v.rows.filter((t) => t.at !== null && t.at >= nowMs - WALLET.windowDays * DAY_MS).length : null, rugTransfers,
        alignment, fundedByDeployer: fundedBy?.kind === 'deployer', freeReceived: freeForVerdict,
        complete: inputsComplete({
          swapsComplete, transfersComplete: !!xfers && !xfers.v.more, creatorsRead: !!known, callsRead: mints !== null,
          alignmentBuilt: !(token && postMs !== null) || alignment !== null, freeChecked,
        }),
      }) : null,
    };
    return reply.send(r.response.parse(body));
  });
}
