// GET /v1/xray/token/:mint (SPEC 5.5.1) and the one verdict builder shared with the deep path (deep.ts).
// Fast path: two CoinGecko calls in parallel, rules R01-R03, R20, R21. The deep path adds R04-R18 through the same builder.
import { Address, routes, type TokenStatus, type XrayTokenResponse } from '@scry/shared';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { fail, within } from '../api/errors.js';
import { CgError, type CgClient, type CgResult, type Priority } from '../cg/client.js';
import { CG_NEGATIVE_TTL_SEC, CG_TTL } from '../cg/ttl.js';
import { readLpFlag, type LpFlag } from './lpflag.js';
import { cloneRule, type Cand } from './clones.js';
import { crowdRule, type CrowdVotes, type RadarReader, type RadarSummary } from './crowd.js';
import { EP } from './endpoints.js';
import type { Headline, Personal } from './extras.js';
import { addrOf, attrsOf, isObj, isoOrNull, isQuoteSide, logoOf, ms, num, poolOf, str, supplyOf, txt } from './parse.js';
import { chainRules, coreRules, type RwaState } from './rules.core.js';
import { DEFAULT_DEX_IDS, ESTABLISHED, FAST_PATH_BUDGET_MS, PENALTY, RULE, RULES_VERSION, RULES_VERSION_DEEP, type DexIds } from './rules.config.js';
import { prefetchTopTraders } from './prefetch.js';
import { storeVerdict } from './store.js';
import { creatorSellRule, poolRules } from './rules.pool.js';
import { smartRules } from './rules.smart.js';
import type { RwaStore } from './rwa.store.js';
import { ref, Sink, type Got, type Slot } from './sink.js';
import type { Deep, Price } from './types.js';
import type { ViewRecorder } from './views.js';

type Doc = unknown;
export type Src = CgResult<Doc>;

export { logoOf, num, str, txt } from './parse.js';

/** The two fast-path CoinGecko requests of a mint (shared with resolve/quick so both hit the same cache keys). */
export function fastRequests(mint: string) {
  const base = `/onchain/networks/solana/tokens/${mint}`;
  return [
    { path: `${base}/info`, query: {} as Record<string, string>, ttlSec: CG_TTL.tokenInfo, negativeTtlSec: CG_NEGATIVE_TTL_SEC },
    { path: base, query: { include: 'top_pools' } as Record<string, string>, ttlSec: CG_TTL.tokenMarket, negativeTtlSec: CG_NEGATIVE_TTL_SEC },
  ] as const;
}

/** The two fast-path CoinGecko sources, in parallel; a source over `ms` counts as failed (SPEC 5.5.1). */
export function fetchFastSources(cg: Pick<CgClient, 'get'>, mint: string, ms: number, priority: Priority = 1): Promise<[PromiseSettledResult<Src>, PromiseSettledResult<Src>]> {
  const late = () => new CgError('timeout', `fast path budget ${ms} ms`);
  const [i, m] = fastRequests(mint);
  return Promise.allSettled([
    within(cg.get<Doc>(i.path, i.query, { ttlSec: i.ttlSec, negativeTtlSec: i.negativeTtlSec, priority }), ms, late),
    within(cg.get<Doc>(m.path, m.query, { ttlSec: m.ttlSec, negativeTtlSec: m.negativeTtlSec, priority }), ms, late),
  ]);
}

export function dexOf(id: string | undefined, ids: DexIds) {
  const m = { ...DEFAULT_DEX_IDS, ...ids };
  return id === m.pumpswap ? 'pumpswap' as const : id === m.damm_v2 ? 'damm_v2' as const : 'other' as const;
}

/** Optional inputs beyond the two fast sources. Without `deep` the verdict is the fast one, exactly as before. */
/**
 * `radar`: the Crowd Radar of the token (R19 and the answer's `radar` field); undefined when no database is wired, so R19 is not asked for.
 * `crowd`: only the votes (R19), for the overlay and Discover, which read `radarVotes`; it is used for R19 before `radar`.
 * `personal`, `news` and `insight`: deep-path extras; they never change `partial`.
 */
export type Ext = { rwa?: RwaState; price?: Slot<Price>; deep?: Deep; radar?: Slot<RadarSummary>; crowd?: Slot<CrowdVotes>; personal?: Personal | null; news?: Got<Headline>; insight?: Got<Headline>; /** Filled with the reasons the verdict skipped rules (names only), for the request log. */ skips?: string[]; /** Filled with what marked the verdict partial (rule ids, or the reason when a skip names no rule), for the request log. */ by?: string[];
  /** Fast path only: the card the Discover feed `lp_dumps` showed for this mint (`readLpFlag`). Deep has its own R07 from fresh events. */
  lp?: LpFlag };

/** A CoinGecko document that is shaped like one: `data.attributes` is an object and `included`, when present, an array. */
export const docOk = (d: unknown): boolean => attrsOf(d) !== null && (!isObj(d) || d.included === undefined || Array.isArray(d.included));

export function buildXray(mint: string, info: Src, market0: Src | undefined, dexIds: DexIds = {}, ext: Ext = {}): XrayTokenResponse {
  const market = market0 && docOk(market0.data) ? market0 : undefined; // a malformed market document counts as "market did not answer"
  const ia = attrsOf(info.data) ?? {};
  const ma = attrsOf(market?.data) ?? {};
  const pool = poolOf(market?.data);
  const deep = ext.deep;
  const s = new Sink();
  const rwa = ext.rwa ?? null;
  const cap = num(ma.market_cap_usd);
  s.established = !!str(ia.coingecko_coin_id) && ia.gt_verified === true && cap !== null && cap >= ESTABLISHED.minMarketCapUsd;
  if (s.established) {
    ESTABLISHED.softRules.forEach((r) => s.quiet.add(r));
    if (!addrOf(ia.developer_address)) { s.quiet.add('R05'); s.quiet.add('R06'); } // no creator on record: the creator rules do not apply
  }
  coreRules(s, { ia, ma, infoAt: info.fetchedAt, marketAt: market?.fetchedAt, rwa, mint22: deep?.mint22 }, !!deep);
  const lp = ia.launchpad_details ?? ma.launchpad_details;
  const completed = (lp as { completed?: unknown } | undefined)?.completed;
  const dex = dexOf(pool?.dexId, dexIds);
  const pa = pool?.attrs ?? {};
  const poolAddr = addrOf(pa.address);
  if (market && !poolAddr) { // the market document answered and names no pool: no liquidity to trade against
    s.add({ rule: 'R22', severity: 'critical', group: 'liquidity', key: 'fact.no_liquidity_pool', pts: PENALTY.critical, sources: ref(EP.market, market.fetchedAt) });
  }
  let cloneStatus: 'CLONE' | 'ORIGINAL' | null = null;
  if (deep) {
    const dev = addrOf(ia.developer_address);
    if (!dev) s.skip('no_creator_address', 'R06'); // no (valid) creator address: R06 and R16 cannot run
    if (market && !poolAddr) s.skip('no_top_pool'); // no top pool in the market document: every pool rule is unevaluated
    const created = ms(pa.pool_created_at);
    chainRules(s, rwa, deep.mint22);
    const quoteSide = isQuoteSide(pool, mint);
    // An established token on the quote side has thousands of pools and this one is another token's: its age, reserve, lock and
    // liquidity events say nothing about the token, so no pool rule runs and a failed pool source is not a gap.
    const pc = {
      deep, dex, dev, devHoldPct: num(ia.developer_holding_percentage), fdvUsd: num(ma.fdv_usd), infoAt: info.fetchedAt, marketAt: market?.fetchedAt, quoteSide,
      market: market && poolAddr ? { reserveUsd: num(pa.reserve_in_usd), createdAtMs: created, at: market.fetchedAt } : undefined,
    };
    if (!(s.established && quoteSide)) poolRules(s, pc);
    creatorSellRule(s, pc); // the token's own trades: counts on either side
    smartRules(s, { deep, dev, totalSupply: supplyOf(ma), poolCreatedMs: created, infoAt: info.fetchedAt });
    const symbol = txt(ia.symbol) ?? txt(ma.symbol);
    if (symbol) {
      const h = isObj(ia.holders) ? ia.holders : {};
      const self: Cand = {
        address: mint, symbol, name: txt(ia.name) ?? txt(ma.name), logoUrl: null, reserveUsd: num(pa.reserve_in_usd), priceUsd: num(ma.price_usd), createdAtMs: created,
        holders: num(h.count), coinId: str(ia.coingecko_coin_id), gtVerified: typeof ia.gt_verified === 'boolean' ? ia.gt_verified : null,
      };
      const top10 = isObj(h.distribution_percentage) ? num(h.distribution_percentage.top_10) : null;
      cloneStatus = cloneRule(s, deep.clones, self, deep.nowMs, { top10 });
    } else s.take(deep.clones, 'R11'); // nothing to search by
  }
  if (ext.lp && !deep) { // the feed's own level and percentage, no thresholds of ours
    const crit = ext.lp.level === 'DANGER';
    s.add({
      rule: 'R07', severity: crit ? 'critical' : 'warn', group: 'liquidity', key: 'fact.lp_removed',
      params: { usd: Math.round(ext.lp.usd), pct: ext.lp.pct, ago: Math.max(0, Math.round((Date.now() - ext.lp.lastMs) / 1000)) },
      pts: crit ? PENALTY.critical : RULE.R07.warnPts, at: ext.lp.lastMs, sources: ref(EP.liq, ext.lp.at),
    });
  }
  crowdRule(s, ext.crowd ?? ext.radar); // R19: only votes of real SGTs (the summary never counts unweighted ones)
  const nowMs = deep?.nowMs ?? Date.now();
  for (const [rule, key, endpoint, item] of [['N01', 'fact.news', EP.news, ext.news], ['N02', 'fact.insight', EP.insights, ext.insight]] as const) {
    if (!item) continue;
    s.add({
      rule, severity: 'info', group: 'context', key, sources: ref(endpoint, item.at),
      params: { title: item.v.title, ...(item.v.source ? { source: item.v.source } : {}), ago: Math.max(0, Math.round((nowMs - item.v.postedAtMs) / 1000)) },
      ...(item.v.url ? { detail: { key: `${key}_link`, params: { url: item.v.url } } } : {}),
    });
  }
  const rwaHit = rwa && rwa !== 'unknown';
  const status: TokenStatus = rwaHit ? 'RWA' : cloneStatus === 'CLONE' ? 'CLONE' : completed === false ? 'LAUNCHPAD'
    : cloneStatus === 'ORIGINAL' ? 'ORIGINAL' : completed === true ? 'GRADUATED' : 'UNKNOWN';
  const top = s.top;
  ext.skips?.push(...s.skips);
  ext.by?.push(...s.marks);
  const price = ext.price ?? deep?.price;
  const priceGot = price && price !== 'failed' ? price.v : null;
  const ats = [info.fetchedAt, market?.fetchedAt, deep ? undefined : ext.lp?.at, ...(deep ? Object.values(deep).map((v) => (isObj(v) && typeof v.at === 'string' ? v.at : undefined)) : [])];
  return {
    token: {
      mint, name: txt(ia.name) ?? txt(ma.name) ?? '', symbol: txt(ia.symbol) ?? txt(ma.symbol) ?? '',
      logoUrl: logoOf(ia.image_url) ?? logoOf(ma.image_url), priceUsd: num(ma.price_usd) ?? priceGot?.priceUsd ?? null, change24hPct: priceGot?.change24hPct ?? null,
      marketCapUsd: num(ma.market_cap_usd), coingeckoCoinId: str(ia.coingecko_coin_id),
      topPool: poolAddr ? { address: poolAddr, dex, reserveUsd: num(pa.reserve_in_usd), createdAt: isoOrNull(pa.pool_created_at) } : null,
      guardSupported: poolAddr !== null && dex !== 'other',
    },
    verdict: {
      id: `v_${mint.slice(0, 8)}`, mint, level: s.level, score: s.score, status, headline: headlineOf(s, top),
      facts: s.sorted(), partial: !market || s.partial, computedBy: 'SCRY',
      dataAsOf: ats.filter((x): x is string => !!x).sort()[0]!, rulesVersion: deep ? RULES_VERSION_DEEP : RULES_VERSION,
    },
    radar: ext.radar && ext.radar !== 'failed' ? ext.radar.v : null,
    personal: ext.personal ?? null,
  };
}

function headlineOf(s: Sink, top: ReturnType<Sink['sorted']>[number] | undefined) {
  if (!top) return { key: 'headline.healthy', params: {} };
  const key = top.title.key.slice('fact.'.length);
  // SPEC 5.5.4: a liquidity removal by the creator with top traders also exiting is the "insiders exiting" phrase
  const exited = s.facts.find((f) => f.rule === 'R12');
  if (top.rule === 'R07' && top.actors?.[0]?.role === 'creator' && exited) {
    return { key: 'headline.insiders_exiting', params: { usd: top.title.params.usd as number, ago: top.title.params.ago as number, k: exited.title.params.k as number, n: exited.title.params.n as number } };
  }
  return { key: `headline.${key}`, params: top.title.params };
}

/** A fulfilled document that is not even an object with attributes counts as a failed source. */
export const sane = (r: PromiseSettledResult<Src>): PromiseSettledResult<Src> =>
  r.status === 'fulfilled' && !docOk(r.value.data) ? { status: 'rejected', reason: new CgError('http', 'unexpected document shape') } : r;

/** Database-backed parts of an X-Ray answer: the Crowd Radar and view recording. Absent = not asked for. */
export type CrowdOpts = {
  /** Where verdicts are stored (verdict.id = row id); absent = the old-style id. */
  db?: PostgresJsDatabase;
  radar?: RadarReader; views?: ViewRecorder;
  /** The wallet of a valid session JWT on the request, else null (the X-Ray routes themselves need only an install token). */
  wallet?: (req: FastifyRequest) => Promise<string | null>;
};

export async function xrayRoutes(app: FastifyInstance, opts: CrowdOpts & { cg?: CgClient; auth: preHandlerAsyncHookHandler; dexIds?: DexIds; budgetMs?: number; rwa?: RwaStore }) {
  const r = routes.xrayToken;
  app.get<{ Params: { mint: string } }>(r.path, { preHandler: opts.auth }, async (req, reply) => {
    const mint = Address.safeParse(req.params.mint);
    const query = r.query.safeParse(req.query);
    if (!mint.success) return fail(reply, 400, 'invalid_mint', 'mint is not a valid address');
    if (!query.success) return fail(reply, 400, 'invalid_query', 'invalid query');
    if (!opts.cg) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    const ms = opts.budgetMs ?? FAST_PATH_BUDGET_MS;
    const late = () => new CgError('timeout', `fast path budget ${ms} ms`);
    const t0 = Date.now();
    const sources = fetchFastSources(opts.cg, mint.data, ms);
    // SPEC 5.5.1: the radar is a database read that starts at once, in parallel with the CoinGecko calls, under the same one budget
    const radarP = opts.radar && within(Promise.resolve(opts.radar(mint.data, ms, t0)), ms, late).catch(() => 'failed' as const); // never longer than the one budget
    const [[info0, market0], rwa] = await Promise.all([
      sources,
      Promise.allSettled([opts.rwa ? within(opts.rwa.byMint(mint.data), ms, late) : Promise.resolve(null)]).then(([x]) => x!),
    ]);
    const [info, market] = [sane(info0), sane(market0)];
    if (info.status === 'rejected') {
      const e = info.reason as unknown;
      const code = e instanceof CgError ? e.code : 'unknown';
      const gone = (x: PromiseSettledResult<unknown>) => x.status === 'rejected' && x.reason instanceof CgError && x.reason.status === 404;
      if (gone(info) && gone(market)) return fail(reply, 404, 'token_not_found', 'token not found');
      if (code === 'config') return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
      req.log.warn({ code }, 'xray fast path: token info unavailable');
      return fail(reply, code === 'budget' ? 503 : 502, 'upstream_unavailable', 'market data unavailable');
    }
    const state: RwaState = rwa.status === 'fulfilled' ? (rwa.value ? { rwaId: rwa.value.rwaId, issuerId: rwa.value.issuerId, updatedAt: rwa.value.updatedAt } : null) : 'unknown';
    const radar = await radarP; // database only: the fast path gets no new CoinGecko call
    const lp = await readLpFlag(opts.cg, mint.data); // the feed's card for this mint, if it showed one (one cache read)
    const skips: string[] = [];
    const by: string[] = [];
    const built = buildXray(mint.data, info.value, market.status === 'fulfilled' ? market.value : undefined, opts.dexIds, { rwa: state, radar, lp, skips, by });
    const body = { ...built, verdict: { ...built.verdict, partial: true } }; // SPEC 4.6: the fast verdict is provisional, the deep one replaces it
    logSources(req.log, 'fast', built.verdict.partial, [
      ...(market.status === 'rejected' ? [['market', codeOf(market.reason)] as const] : []),
      ...(rwa.status === 'rejected' ? [['rwa', codeOf(rwa.reason)] as const] : []),
      ...(radar === 'failed' ? [['radar', 'failed'] as const] : []),
    ], skips, by);
    prefetchTopTraders(opts.cg, [mint.data]); // a deep request opened next finds top_traders in the cache
    await reply.send(r.response.parse(await storeVerdict(opts.db, body, req.log)));
    opts.views?.record(req, mint.data);
    return reply;
  });
}

/** Reason code of a failed source: the CoinGecko error code, `parse` (the parser rejected the document), else `error`. Never the message. */
export const codeOf = (e: unknown): string => (e instanceof CgError ? e.code : e === 'parse' ? 'parse' : 'error');

/** One info line per X-Ray request that is partial or had something fail or skip: which sources failed, were late or were rejected by their parser (names and codes only) and which rules skipped, so a `partial` verdict is explained. */
export function logSources(log: { info(o: object, m: string): void }, route: 'fast' | 'deep', partial: boolean, failed: ReadonlyArray<readonly [string, string]>, skips: string[], by: string[]): void {
  if (!partial && !failed.length && !skips.length) return; // everything arrived: no extra line
  log.info({ route, partial, failed: failed.map(([source, code]) => ({ source, code })), skipped: [...new Set(skips)], by: [...new Set(by)] }, 'xray sources');
}
