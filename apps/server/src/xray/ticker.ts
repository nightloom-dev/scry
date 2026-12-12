// GET /v1/xray/ticker/:symbol (SPEC 5.4.2): the canonical token of a symbol and its clones.
import { routes, type XrayTickerResponse } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { fail, within } from '../api/errors.js';
import { CgError, type CgClient } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { loadCandidates, rank, type Cand } from './clones.js';
import { extractEntities } from '@scry/shared';
import { iso, r1, rowsAt, str } from './parse.js';
import { CLONE_SCORE, TICKER_BUDGET_MS } from './rules.config.js';

/** `$NVDA` or `nvda`: a ticker by the shared grammar (letter first, 2-15 letters or digits), without the dollar sign; null otherwise. */
export const cleanSymbol = (raw: string): string | null => {
  const s = raw.replace(/^\$/, '');
  const e = extractEntities(`$${s}`);
  return e.length === 1 && e[0]!.kind === 'ticker' && e[0]!.symbol === s ? s : null;
};

/** Id of the RWA whose symbol equals `symbol` in the `rwas/list` document; undefined when the shape is unexpected. */
export function rwaIdOf(doc: unknown, symbol: string): string | null | undefined {
  const rows = rowsAt(doc, '', 'data', 'rwas');
  if (!rows) return undefined;
  return rows.find((r) => str(r.symbol)?.toLowerCase() === symbol.toLowerCase() && str(r.id))?.id as string | undefined ?? null;
}

const view = (x: { c: Cand; score: number }, now: number, status: 'ORIGINAL' | 'CLONE') => ({
  address: x.c.address, symbol: x.c.symbol, name: x.c.name, logoUrl: x.c.logoUrl, reserveUsd: x.c.reserveUsd, priceUsd: x.c.priceUsd,
  ageHours: x.c.createdAtMs === null ? null : r1(Math.max(0, now - x.c.createdAtMs) / 3_600_000), holders: x.c.holders === null ? null : Math.round(x.c.holders),
  coingeckoCoinId: x.c.coinId, score: Math.round(x.score), status,
});

export async function xrayTickerRoutes(app: FastifyInstance, opts: { cg?: CgClient; auth: preHandlerAsyncHookHandler; budgetMs?: number; now?: () => number }) {
  const r = routes.xrayTicker;
  app.get<{ Params: { symbol: string } }>(r.path, { preHandler: opts.auth }, async (req, reply) => {
    const symbol = cleanSymbol(req.params.symbol);
    if (!symbol) return fail(reply, 400, 'invalid_symbol', 'symbol is not valid');
    if (!opts.cg) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    const ms = opts.budgetMs ?? TICKER_BUDGET_MS;
    const late = () => new CgError('timeout', `ticker budget ${ms} ms`);
    const now = (opts.now ?? Date.now)();
    const [set, list] = await Promise.allSettled([
      within(loadCandidates(opts.cg, symbol, now, CLONE_SCORE.searchPages), ms, late),
      within(opts.cg.get('/rwas/list', {}, { ttlSec: CG_TTL.rwa, priority: 1 }), ms, late),
    ]);
    if (set.status === 'rejected') {
      const e = set.reason as unknown;
      if (e instanceof CgError && e.code === 'config') return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
      req.log.warn({ code: e instanceof CgError ? e.code : 'unknown' }, 'xray ticker: pool search unavailable');
      return fail(reply, 502, 'upstream_unavailable', 'market data unavailable');
    }
    const rwaId = list.status === 'fulfilled' ? rwaIdOf(list.value.data, symbol) : undefined; // undefined: list failed or malformed
    const { ranked, ambiguous } = rank(set.value.cands, now);
    const [first, ...rest] = ranked;
    const times = [...set.value.sources.map((s) => s.fetchedAt), ...(list.status === 'fulfilled' ? [list.value.fetchedAt] : [])].sort();
    const note = ambiguous ? 'clones.ambiguous' : !set.value.complete || rwaId === undefined ? 'clones.incomplete' : !first ? 'clones.none' : 'clones.note';
    const body: XrayTickerResponse = {
      symbol, count: ranked.length, canonical: first ? view(first, now, 'ORIGINAL') : null,
      clones: rest.sort((a, b) => (b.c.reserveUsd ?? 0) - (a.c.reserveUsd ?? 0)).slice(0, CLONE_SCORE.clonesMax).map((x) => view(x, now, 'CLONE')),
      ambiguous, rwaId: rwaId ?? null, note: { key: note, params: {} }, dataAsOf: times[0] ?? iso(now),
    };
    return reply.send(r.response.parse(body));
  });
}
