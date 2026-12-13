// GET /v1/xray/rwa/:query (SPEC 5.8): issuers, Solana tokens of a tokenized asset and their premium to the aggregated price.
import { Address, routes, type XrayRwaResponse } from '@scry/shared';
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { fail, within } from '../api/errors.js';
import { CgError, type CgClient } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { EP, NET } from './endpoints.js';
import { addrOf, attrsOf, iso, isObj, ms, num, rowsAt, str, txt, type Obj } from './parse.js';
import { MULTI_BATCH, NYSE, RWA_BUDGET_MS } from './rules.config.js';
import { liveFlowOf } from './flow.js';
import { change24hFromChart, mostLiquid, rwaVerdict } from './rwa.verdict.js';
import { parseBalances } from './wallet.parse.js';
import type { RwaRow, RwaStore } from './rwa.store.js';
import { ref, type SrcRef } from './sink.js';
import { rwaIdOf } from './ticker.js';

/** NYSE regular session by the static calendar: weekends, holidays, outside 09:30-16:00 (13:00 on early-close days) New York time. */
export function marketClosed(nowMs: number): boolean {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: NYSE.tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit' })
    .formatToParts(nowMs).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  const min = Number(p.hour) * 60 + Number(p.minute);
  if (p.weekday === 'Sat' || p.weekday === 'Sun' || (NYSE.holidays as readonly string[]).includes(day)) return true;
  const close = (NYSE.earlyClose as readonly string[]).includes(day) ? NYSE.earlyCloseMin : NYSE.closeMin;
  return min < NYSE.openMin || min >= close;
}

const solanaMint = (t: Obj): string | null => {
  const pl = isObj(t.platforms) ? t.platforms : {};
  const m = str(pl.solana);
  return m && Address.safeParse(m).success ? m : null;
};

/** The one `rwas/{id}` request (also the cache key), shared by the RWA route and resolve. */
export const RWA_ASSET_QUERY = { tokens: true, tokenized_market_data: true } as const;
/** Attributes of a `rwas/{id}` document (JSON:API or flat); null when it is neither. */
export const rwaAttrsOf = (doc: unknown): Obj | null => attrsOf(doc) ?? (isObj(doc) ? doc : null);
/** Solana tokens named by a `rwas/{id}` document. */
export const rwaTokensOf = (aa: Obj): Array<{ mint: string; issuer: string | null; issuerId: string | null; symbol: string | null }> =>
  (Array.isArray(aa.tokens) ? aa.tokens.filter(isObj) : []).flatMap((t) => { const m = solanaMint(t); return m ? [{ mint: m, issuer: isObj(t.issuer_details) ? str(t.issuer_details.name) ?? str(t.issuer_details.id) : null, issuerId: isObj(t.issuer_details) ? str(t.issuer_details.id) ?? str(t.issuer_details.name) : null, symbol: txt(t.symbol)?.toUpperCase() ?? null }] : []; });

export async function xrayRwaRoutes(app: FastifyInstance, opts: { cg?: CgClient; auth: preHandlerAsyncHookHandler; rwa?: RwaStore; budgetMs?: number; now?: () => number; wallet?: (req: FastifyRequest) => Promise<string | null> }) {
  const r = routes.xrayRwa;
  app.get<{ Params: { query: string } }>(r.path, { preHandler: opts.auth }, async (req, reply) => {
    const query = /^\$?[\w.-]{1,32}$/.test(req.params.query) ? req.params.query.replace(/^\$/, '') : null; // a symbol (NVDA) or an asset id (nvidia)
    if (!query) return fail(reply, 400, 'invalid_query', 'query is not valid');
    const q = r.query.safeParse(req.query);
    if (!q.success) return fail(reply, 400, 'invalid_query', 'invalid query');
    const cg = opts.cg;
    if (!cg) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    const budget = opts.budgetMs ?? RWA_BUDGET_MS;
    const late = () => new CgError('timeout', `rwa budget ${budget} ms`);
    const get = (path: string, q: Record<string, string | number | boolean>, ttl: number = CG_TTL.rwa) => within(cg.get(path, q, { ttlSec: ttl, priority: 1 }), budget, late);
    const notFound = () => fail(reply, 404, 'rwa_not_found', 'no tokenized asset for this query');
    let noKey = false; // the client refuses every call without COINGECKO_API_KEY
    const list = await get('/rwas/list', {}).catch((e: unknown) => { noKey = e instanceof CgError && e.code === 'config'; return null; });
    if (noKey) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    const sources: SrcRef[] = list ? ref(EP.rwaList, list.fetchedAt) : [];
    // the query is a symbol (NVDA) or an asset id (nvidia)
    const id = list ? rwaIdOf(list.data, query) ?? rowsAt(list.data, '', 'data', 'rwas')?.find((x) => str(x.id)?.toLowerCase() === query.toLowerCase())?.id as string | undefined : undefined;
    let rows: RwaRow[] = [];
    try { rows = opts.rwa ? await within(opts.rwa.byAsset(id ?? query), budget, late) : []; } catch { /* allow-list unreadable: the asset document below still names the Solana tokens */ }
    const assetId = id ?? rows[0]?.rwaId;
    if (!assetId) return list ? notFound() : fail(reply, 502, 'upstream_unavailable', 'market data unavailable');
    let asset: Awaited<ReturnType<typeof get>>;
    try { asset = await get(`/rwas/${encodeURIComponent(assetId)}`, RWA_ASSET_QUERY); } catch (e) {
      if (e instanceof CgError && e.status === 404 && !rows.length) return notFound();
      return fail(reply, 502, 'upstream_unavailable', 'market data unavailable');
    }
    const aa = rwaAttrsOf(asset.data);
    if (!aa) return fail(reply, 502, 'upstream_unavailable', 'market data unavailable');
    sources.push(...ref(EP.rwa, asset.fetchedAt));
    const apiTokens = rwaTokensOf(aa);
    const mints = [...new Set([...rows.map((x) => x.mint), ...apiTokens.map((t) => t.mint)])];
    const aggregated = isObj(aa.tokenized_market_data) ? num(aa.tokenized_market_data.current_price) : null;
    const chunks = Array.from({ length: Math.ceil(mints.length / MULTI_BATCH) }, (_, i) => mints.slice(i * MULTI_BATCH, (i + 1) * MULTI_BATCH));
    // ADR-0024 "You": SPEC 4.6 p.3, as on the deep token route: only the connected wallet's own holdings (a valid session JWT whose wallet equals `?wallet=`), else no call
    const wallet = q.data.wallet && q.data.wallet === (await opts.wallet?.(req)) ? q.data.wallet : undefined;
    const [multis, chart, balances] = await Promise.all([
      Promise.all(chunks.map((c) => get(`${NET}/tokens/multi/${c.join(',')}`, { include: 'top_pools' }, CG_TTL.tokensMulti).catch(() => null))),
      get(`/rwas/${encodeURIComponent(assetId)}/market_chart`, {}).catch(() => null),
      wallet ? get(`/onchain/wallets/${wallet}/balances`, { networks: 'solana' }, CG_TTL.wallet).then((x) => { const v = parseBalances(x.data); return v && { v, at: x.fetchedAt }; }, () => null) : undefined,
    ]);
    const byMint = new Map<string, { price: number | null; reserve: number | null; noPool: boolean; pool: string | null }>();
    for (const multi of multis) {
      if (!multi) continue;
      const d = isObj(multi.data) ? multi.data : {};
      const pools = new Map((Array.isArray(d.included) ? d.included.filter(isObj) : []).map((i) => [str(i.id), isObj(i.attributes) ? num(i.attributes.reserve_in_usd) : null] as const));
      const addrs = new Map((Array.isArray(d.included) ? d.included.filter(isObj) : []).map((i) => [str(i.id), (isObj(i.attributes) ? addrOf(i.attributes.address) : null) ?? addrOf(str(i.id)?.replace(/^solana_/, ''))] as const));
      for (const t of Array.isArray(d.data) ? d.data.filter(isObj) : []) {
        const a = isObj(t.attributes) ? t.attributes : {};
        const top = isObj(t.relationships) && isObj(t.relationships.top_pools) && Array.isArray(t.relationships.top_pools.data) ? t.relationships.top_pools.data.find(isObj) : undefined;
        const m = str(a.address);
        if (m) byMint.set(m, { price: num(a.price_usd), reserve: top ? (pools.get(str(top.id)) ?? null) : null, pool: top ? (addrs.get(str(top.id)) ?? null) : null, noPool: !top && isObj(t.relationships) && isObj(t.relationships.top_pools) && Array.isArray(t.relationships.top_pools.data) }); // empty list = no pool; no list = unknown
      }
      sources.push(...ref(EP.multi, multi.fetchedAt));
    }
    const rawPts = chart && isObj(chart.data) && Array.isArray(chart.data.tokenized_prices) ? (chart.data.tokenized_prices as unknown[]) : undefined;
    const points = (rawPts ?? []).flatMap((p) => { const t = Array.isArray(p) ? ms(p[0]) : null; const v = Array.isArray(p) ? num(p[1]) : null; return t !== null && v !== null ? [[t, v] as [number, number]] : []; });
    if (chart && rawPts) sources.push(...ref(EP.rwaChart, chart.fetchedAt));
    const now = (opts.now ?? Date.now)();
    if (balances) sources.push(...ref(EP.walletBalances, balances.at));
    const tokens = mints.map((m) => {
      const row = rows.find((x) => x.mint === m);
      const api = apiTokens.find((t) => t.mint === m);
      const mk = byMint.get(m);
      const price = mk?.price ?? null;
      return {
        mint: m, issuer: api?.issuer ?? row?.issuerId ?? '', symbol: (row?.symbol ?? api?.symbol ?? '').toUpperCase(), priceUsd: price,
        premiumPct: price !== null && aggregated ? Math.round(((price - aggregated) / aggregated) * 10_000) / 100 : null, topPoolReserveUsd: mk?.reserve ?? null,
      };
    });
    // ADR-0024. backing / redeemable: the rwas/{id} answer has no explicit field for either (no backing, collateral or redemption key on
    // the asset or its tokens), so they are null; nothing is derived from issuer names.
    const apiChange = isObj(aa.tokenized_market_data) ? num(aa.tokenized_market_data.price_change_percentage_24h) : null;
    const lead = mostLiquid(tokens.map((t) => ({ ...t, reserveUsd: t.topPoolReserveUsd, noPool: byMint.get(t.mint)?.noPool ?? false })));
    // ADR-0024 liveFlow: the top pool of the most liquid token; one pool-trades read after the market answer (same cache entry as the live poller)
    let liveFlow: XrayRwaResponse['liveFlow'];
    if (!lead) liveFlow = null;
    else if (byMint.get(lead.mint)?.noPool) liveFlow = null;
    else {
      const pool = byMint.get(lead.mint)?.pool;
      const t = pool ? await get(`${NET}/pools/${pool}/trades`, {}, CG_TTL.poolTradesLive).catch(() => null) : null;
      const flow = t ? liveFlowOf(t.data, lead.mint, lead.symbol || null) : undefined;
      if (t && flow !== undefined) { liveFlow = flow; sources.push(...ref(EP.poolTrades, t.fetchedAt)); }
    }
    const body: XrayRwaResponse = {
      query, asset: { id: assetId, name: txt(aa.name) ?? assetId, symbol: txt(aa.symbol)?.toUpperCase() ?? query.toUpperCase() },
      aggregatedPriceUsd: aggregated, marketClosed: marketClosed(now),
      tokens,
      chart: points, dataAsOf: sources.map((s) => s.fetchedAt).sort()[0] ?? iso(now), sources,
      ...(liveFlow !== undefined ? { liveFlow } : {}),
      verdict: rwaVerdict(lead), change24hPct: apiChange ?? (rawPts ? change24hFromChart(points) : null), backing: null, redeemable: null,
      ...(wallet ? { personal: balances ? { holdings: balances.v.filter((b) => mints.includes(b.mint) && b.amount !== null && b.amount > 0).map((b) => ({ mint: b.mint, amount: b.amount!, valueUsd: b.valueUsd })) } : null } : {}),
    };
    return reply.send(r.response.parse(body));
  });
}
