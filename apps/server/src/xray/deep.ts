// GET /v1/xray/token/:mint/deep (SPEC 5.5.2): every source runs in parallel inside one time budget; a source that failed or
// was late means the rules that need it are skipped and the verdict is `partial`. The verdict itself comes from buildXray.
import { Address, routes } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { fail, within } from '../api/errors.js';
import { CgError, type CgClient } from '../cg/client.js';
import { CG_NEGATIVE_TTL_SEC, CG_TTL } from '../cg/ttl.js';
import { loadCandidates } from './clones.js';
import { topTradersRequest } from './prefetch.js';
import { parseHeadline, personalOf, type Headline } from './extras.js';
import { parseBalances, parsePnl } from './wallet.parse.js';
import { parseChart, parseDevPnl, parseHolders, parseLiq, parsePool, parsePrice, parseTrades, parseTraders } from './deep.parse.js';
import { NET } from './endpoints.js';
import { liveFlowOf, price1hOf } from './flow.js';
import { addrOf, attrsOf, isQuoteSide, iso, ms, poolOf, str, txt } from './parse.js';
import { CLONE_SCORE, FLOW, DEEP_PATH_BUDGET_MS, DEEP_CALL, RANGE_FROM_SLACK_SEC, RANGE_LAG_MARGIN_SEC, RANGE_MAX_PAGES, RANGE_WINDOW_SEC, RULE, TOP_HOLDERS_MAX, type DexIds } from './rules.config.js';
import type { RwaState } from './rules.core.js';
import type { RwaStore } from './rwa.store.js';
import type { Slot } from './sink.js';
import { storeVerdict } from './store.js';
import { dexOf, buildXray, codeOf, fastRequests, logSources, type CrowdOpts, type Src } from './token.js';
import { dangerousExtensions, mintAuthorities } from './token2022.js';
import type { Deep, Ext22, Trade } from './types.js';

export type MintAccount = (mint: string) => Promise<{ owner: string; dataB64: string } | null>;
export type DeepOpts = CrowdOpts & { cg?: CgClient; auth: preHandlerAsyncHookHandler; dexIds?: DexIds; deepBudgetMs?: number; rwa?: RwaStore; mintAccount?: MintAccount; now?: () => number };

export async function xrayDeepRoutes(app: FastifyInstance, opts: DeepOpts) {
  const r = routes.xrayTokenDeep;
  app.get<{ Params: { mint: string } }>(r.path, { preHandler: opts.auth }, async (req, reply) => {
    const mint = Address.safeParse(req.params.mint);
    if (!mint.success) return fail(reply, 400, 'invalid_mint', 'mint is not a valid address');
    const query = r.query.safeParse(req.query);
    if (!query.success) return fail(reply, 400, 'invalid_query', 'invalid query');
    const cg = opts.cg;
    if (!cg) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    const budget = opts.deepBudgetMs ?? DEEP_PATH_BUDGET_MS;
    const now = opts.now ?? Date.now;
    const deadline = Date.now() + budget;
    const left = () => Math.max(1, deadline - Date.now());
    const late = () => new CgError('timeout', `deep path budget ${budget} ms`);
    const a = mint.data;
    const get = (path: string, q: Record<string, string | number | boolean>, ttlSec: number) => within(cg.get(path, q, { ttlSec, negativeTtlSec: CG_NEGATIVE_TTL_SEC, priority: 1, ...DEEP_CALL }), left(), late);
    /** A slot that never rejects: arrived, or 'failed' (error, late, unexpected shape). */
    const failed: Array<readonly [string, string]> = []; // source name and reason code of every slot that did not arrive, for the log line
    const slot = async <T>(name: string, p: () => Promise<{ data: unknown; fetchedAt: string }>, parse: (d: unknown) => T | null): Promise<Slot<T>> => {
      try {
        const x = await p(); const v = parse(x.data);
        if (v === null) { failed.push([name, 'parse']); return 'failed'; }
        return { v, at: x.fetchedAt };
      } catch (e) { failed.push([name, codeOf(e)]); return 'failed'; }
    };
    /** trades/range answers newest first, 100 per page, `meta.next_cursor` for older ones. The window is only RANGE_WINDOW_SEC long (see
     *  rules.config.ts), usually one page; follow the cursor to the window start, at most RANGE_MAX_PAGES calls. Every page call gets what is
     *  left of the deep budget as its timeout and no page starts when nothing is left; a window not covered by then throws: failed source,
     *  partial, like any other deep source that did not arrive. Pages after the first are cached under their cursor like any call. */
    const readRange = async (path: string, from: number, to: number, ttlSec: number) => {
      const rows: unknown[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < RANGE_MAX_PAGES; page++) {
        if (deadline - Date.now() <= 0) throw late();
        const res = await within(cg.get<{ data?: unknown; meta?: { next_cursor?: unknown } }>(path, { from, to, ...(cursor ? { cursor } : {}) }, { ttlSec, priority: 1, ...DEEP_CALL }), left(), late);
        if (!Array.isArray(res.data.data)) return res; // wrong container: the parser rejects it
        rows.push(...res.data.data);
        const next = res.data.meta?.next_cursor;
        if (typeof next !== 'string' || next === '') return { data: { data: rows }, fetchedAt: res.fetchedAt };
        cursor = next;
      }
      throw new CgError('http', `trades/range window not exhausted in ${RANGE_MAX_PAGES} pages`);
    };
    const base = `${NET}/tokens/${a}`;
    const [fi, fm] = fastRequests(a);
    const fetchDoc = (q: typeof fi | typeof fm) => within(cg.get<Src['data']>(q.path, q.query, { ttlSec: q.ttlSec, negativeTtlSec: q.negativeTtlSec, priority: 1, ...DEEP_CALL }), left(), late)
      .then((v) => { if (!attrsOf(v.data)) throw new CgError('http', 'unexpected document shape'); return v; });
    /** A started promise gets its handler here, at creation: the session check below awaits before the results are read, and a fast
     *  rejection in that gap would be an unhandled rejection (a crash under Node 24). The rejection still reaches whoever reads the promise later. */
    const started = <T>(p: Promise<T>): Promise<T> => { p.catch(() => {}); return p; };
    const infoP = started(fetchDoc(fi));
    const marketP = started(fetchDoc(fm));
    const rwaP = started(opts.rwa ? within(opts.rwa.byMint(a), left(), late) : Promise.resolve(null));
    const independent = Promise.all([
      slot('token_price', () => get(`/onchain/simple/networks/solana/token_price/${a}`, { include_24hr_price_change: true, include_total_reserve_in_usd: true }, CG_TTL.tokenPrice), (d) => parsePrice(d, a)),
      slot('top_holders', () => get(`${base}/top_holders`, { holders: TOP_HOLDERS_MAX, include_pnl_details: true }, CG_TTL.topHolders), parseHolders),
      slot('top_traders', () => { const q = topTradersRequest(a); return get(q.path, q.query, q.ttlSec); }, parseTraders),
      slot('holders_chart', () => get(`${base}/holders_chart`, { days: 7 }, CG_TTL.holdersChart), parseChart),
      slot<Ext22>('mint_account', async () => {
        if (!opts.mintAccount) throw new Error('no rpc');
        const acc = await within(opts.mintAccount(a), left(), late);
        return { data: acc, fetchedAt: iso(now()) };
      }, (acc) => {
        const x = acc as { owner: string; dataB64: string } | null;
        const flags = x ? dangerousExtensions(x.owner, x.dataB64) : null;
        const authorities = x ? mintAuthorities(x.dataB64) : null;
        return flags && authorities ? { program: 'spl-token', flags, authorities } : null;
      }),
    ]);
    // the personal context of `?wallet=`: two wallet documents, both cached; a failure leaves `personal` null
    // SPEC 4.6 p.3: only the connected wallet's own context: a valid session JWT whose wallet equals `?wallet=`; otherwise no call at all
    const wallet = query.data.wallet && query.data.wallet === (await opts.wallet?.(req)) ? query.data.wallet : undefined;
    const personalP = wallet ? Promise.all([
      slot('wallet_balances', () => get(`/onchain/wallets/${wallet}/balances`, { networks: 'solana' }, CG_TTL.wallet), parseBalances),
      slot('wallet_pnl', () => get(`/onchain/wallets/${wallet}/pnl`, { networks: 'solana' }, CG_TTL.wallet), parsePnl),
    ]) : Promise.resolve(undefined);
    // news and insights of a listed coin (needs `coingecko_coin_id` from the token info); optional, never marks the verdict partial
    // A document that parses as an object or list but holds no usable item (tokenized stocks: no news at all) is "nothing to show", not a failed source;
    // only a body that is not a document (a string, null) counts as a parse failure.
    const NOTHING = Object.freeze({ title: '', url: null, source: null, postedAtMs: 0 }) as Headline;
    const headline = (path: string, coin: string, ttl: number) => slot<Headline>(path.slice(1), () => get(path, { coin_id: coin }, ttl), (d) => parseHeadline(d) ?? (typeof d === 'object' && d !== null ? NOTHING : null));
    const shown = (s: Slot<Headline> | undefined) => (s && s !== 'failed' && s.v !== NOTHING ? s : undefined);
    const extrasP = infoP.then((i) => {
      const coin = str(attrsOf(i.data)?.coingecko_coin_id);
      return coin ? Promise.all([headline('/news', coin, CG_TTL.news), headline('/insights', coin, CG_TTL.insights)]) : undefined;
    }, () => undefined);
    // the radar is a database read started at once, so a slow CoinGecko call cannot eat its time; nothing awaits between here and the Promise.all that reads it
    const radarP = opts.radar?.(a, left(), now());
    // sources that need the token documents: the top pool, the creator, the symbol
    const dependent = Promise.all([infoP.catch(() => null), marketP.catch(() => null)]).then(async ([info, market]) => {
      const ia = attrsOf(info?.data) ?? {};
      const ma = attrsOf(market?.data) ?? {};
      const pool = poolOf(market?.data);
      const pa = pool?.attrs ?? {};
      const poolAddr = addrOf(pa.address);
      const dex = dexOf(pool?.dexId, opts.dexIds ?? {});
      const dev = addrOf(ia.developer_address);
      const created = ms(pa.pool_created_at);
      const symbol = txt(ia.symbol) ?? txt(ma.symbol);
      const toSec = created === null ? null : Math.floor((created + RANGE_WINDOW_SEC * 1000) / 1000);
      // the token's recent trades: read for R06/R12 when the creator is known, and always for the live flow (one call either way)
      const rawTrades = info ? slot('trades', () => get(`${base}/trades`, {}, CG_TTL.tokenTrades), (d) => d) : undefined;
      const [pl, liq, trades, devPnl, range, clones, ohlcv] = await Promise.all([
        poolAddr ? slot('pool', () => get(`${NET}/pools/${poolAddr}`, { include: 'base_token,quote_token,dex', include_volume_breakdown: true }, CG_TTL.pool), parsePool) : undefined,
        poolAddr && dex !== 'other' ? slot('liquidity_events', () => get(`${NET}/pools/${poolAddr}/liquidity_events`, { per_page: RULE.R07.eventsPerPage }, CG_TTL.liquidityEvents), parseLiq) : undefined,
        info && dev ? rawTrades!.then((t): Slot<Trade[]> => { const v = t && t !== 'failed' ? parseTrades(t.v) : null; return t && t !== 'failed' && v ? { v, at: t.at } : 'failed'; }) : undefined,
        info && dev ? slot('dev_pnl', () => get(`/onchain/wallets/${dev}/pnl`, { networks: 'solana' }, CG_TTL.wallet), parseDevPnl) : undefined,
        poolAddr && created !== null && toSec !== null && !isQuoteSide(pool, a) // R18 reads the first buys of the base token: not this token's on the quote side
          ? slot('trades_range', () => readRange(`${NET}/pools/${poolAddr}/trades/range`, Math.floor(created / 1000) - RANGE_FROM_SLACK_SEC, toSec, (toSec + RANGE_LAG_MARGIN_SEC) * 1000 < now() ? CG_TTL.poolTradesRange : 0), parseTrades) : undefined,
        info && symbol ? slot('clones', () => within(loadCandidates(cg, symbol, now(), CLONE_SCORE.searchPagesDeep, a, DEEP_CALL), left(), late).then((c) => ({ data: c, fetchedAt: c.at })), (c) => c as Awaited<ReturnType<typeof loadCandidates>>) : undefined,
        // ADR-0024 price1h: minute candles of the top pool, priced in USD for this token whichever side of the pool it is on
        poolAddr ? slot('ohlcv', () => get(`${NET}/pools/${poolAddr}/ohlcv/minute`, { aggregate: 1, limit: FLOW.price1hMax, currency: 'usd', token: a }, CG_TTL.ohlcvMinute), (d) => price1hOf(d, now()) ?? null) : undefined,
      ]);
      return { deep: { pool: pl, liq, trades, devPnl, range, clones }, ohlcv, flow: await rawTrades, symbol };
    });
    const [info, market, rwaR, ind, dep, pers, extras, radar] = await Promise.all([infoP.then((v) => ({ v }), (e: unknown) => ({ e })), marketP.then((v) => ({ v }), (e: unknown) => ({ e })), rwaP.then((v) => ({ v }), () => ({ e: 1 })), independent, dependent, personalP, extrasP, radarP]);
    if ('e' in info) {
      const e = info.e;
      const code = e instanceof CgError ? e.code : 'unknown';
      const gone = (x: object) => 'e' in x && x.e instanceof CgError && x.e.status === 404;
      if (gone(info) && gone(market)) return fail(reply, 404, 'token_not_found', 'token not found');
      if (code === 'config') return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
      req.log.warn({ code }, 'xray deep path: token info unavailable');
      return fail(reply, code === 'budget' ? 503 : 502, 'upstream_unavailable', 'market data unavailable');
    }
    const rwa: RwaState = 'e' in rwaR ? 'unknown' : rwaR.v ? { rwaId: rwaR.v.rwaId, issuerId: rwaR.v.issuerId, updatedAt: rwaR.v.updatedAt } : null;
    const [price, holders, traders, chart, mint22] = ind;
    const deepData: Deep = { nowMs: now(), price, holders, traders, chart, mint22, ...dep.deep };
    // a source asked for but missing the mint account callback counts as failed, so the verdict says partial
    const got = <T>(s: Slot<T> | undefined) => (s && s !== 'failed' ? s.v : null);
    const personal = pers ? personalOf(a, got(pers[0]), got(pers[1])) : null;
    const [news, insight] = extras ?? [];
    if ('e' in market) failed.push(['market', codeOf(market.e)]);
    if ('e' in rwaR) failed.push(['rwa', codeOf(rwaR.e)]);
    if (radar === 'failed') failed.push(['radar', 'failed']);
    const skips: string[] = [];
    const by: string[] = [];
    const body = buildXray(a, info.v, 'e' in market ? undefined : market.v, opts.dexIds, { rwa, deep: deepData, radar, personal, skips, by, news: shown(news), insight: shown(insight) });
    logSources(req.log, 'deep', body.verdict.partial, failed, skips, by);
    // ADR-0024: a failed or missing source leaves only its own field out
    const price1h = dep.ohlcv && dep.ohlcv !== 'failed' ? dep.ohlcv.v : undefined;
    const flow = dep.flow && dep.flow !== 'failed' ? liveFlowOf(dep.flow.v, a, dep.symbol ?? null) : undefined;
    const full = { ...body, token: price1h ? { ...body.token, price1h } : body.token, ...(flow !== undefined ? { liveFlow: flow } : {}) };
    await reply.send(r.response.parse(await storeVerdict(opts.db, full, req.log)));
    opts.views?.record(req, a);
    return reply;
  });
}
