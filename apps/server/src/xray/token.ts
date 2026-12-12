// GET /v1/xray/token/:mint, M0 fast path (SPEC 5.5.1, 5.5.5): two CoinGecko calls in parallel, rules R01-R03, R20, R21.
// The remaining rules R04-R19 and the deep path are scry-0ow.34 (M1).
import { Address, routes, type Fact, type TokenStatus, type XrayTokenResponse } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { apiError, within } from '../api/errors.js';
import { CgError, type CgClient, type CgResult } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { DEFAULT_DEX_IDS, FAST_PATH_BUDGET_MS, LEVEL_CAUTION_BELOW, LEVEL_DANGER_BELOW, PENALTY, RULES_VERSION, type DexIds } from './rules.config.js';

const INFO = 'onchain/networks/solana/tokens/{a}/info';
const MARKET = 'onchain/networks/solana/tokens/{a}?include=top_pools';

type Attrs = Record<string, unknown>;
type Doc = { data?: { attributes?: Attrs }; included?: Array<{ type?: string; attributes?: Attrs; relationships?: { dex?: { data?: { id?: string } } } }> };
export type Src = CgResult<Doc>;

export const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
export const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Logo URLs: GeckoTerminal sends `missing.png` for tokens without one; keep only absolute http(s) URLs (Candidate/TokenSummary logoUrl is z.url()). */
export function logoOf(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  try { return ['http:', 'https:'].includes(new URL(s).protocol) ? s : null; } catch { return null; }
}

/** The two fast-path CoinGecko requests of a mint (shared with resolve/quick so both hit the same cache keys). */
export function fastRequests(mint: string) {
  const base = `/onchain/networks/solana/tokens/${mint}`;
  return [
    { path: `${base}/info`, query: {} as Record<string, string>, ttlSec: CG_TTL.tokenInfo },
    { path: base, query: { include: 'top_pools' } as Record<string, string>, ttlSec: CG_TTL.tokenMarket },
  ] as const;
}

/** The two fast-path CoinGecko sources, in parallel; a source over `ms` counts as failed (SPEC 5.5.1). */
export function fetchFastSources(cg: CgClient, mint: string, ms: number): Promise<[PromiseSettledResult<Src>, PromiseSettledResult<Src>]> {
  const late = () => new CgError('timeout', `fast path budget ${ms} ms`);
  const [i, m] = fastRequests(mint);
  return Promise.allSettled([
    within(cg.get<Doc>(i.path, i.query, { ttlSec: i.ttlSec, priority: 1 }), ms, late),
    within(cg.get<Doc>(m.path, m.query, { ttlSec: m.ttlSec, priority: 1 }), ms, late),
  ]);
}

/** Documented shape: nullable status string, 'no' = revoked. Active only for 'yes' or an address; anything else is unknown: no fact. */
const active = (v: unknown) => v === 'yes' || (typeof v === 'string' && Address.safeParse(v).success);

function dexOf(id: string | undefined, ids: DexIds) {
  const m = { ...DEFAULT_DEX_IDS, ...ids };
  return id === m.pumpswap ? 'pumpswap' as const : id === m.damm_v2 ? 'damm_v2' as const : 'other' as const;
}

export function buildXray(mint: string, info: Src, market: Src | undefined, dexIds: DexIds = {}): XrayTokenResponse {
  const ia = info.data.data?.attributes ?? {};
  const ma = market?.data.data?.attributes ?? {};
  const pool = market?.data.included?.find((i) => i.type === 'pool');
  const infoSrc = [{ endpoint: INFO, fetchedAt: info.fetchedAt }];
  const facts: Fact[] = [];
  const pen = new Map<Fact, number>(); // penalty per fact, kept off the wire object
  const penalty = (f: Fact) => pen.get(f) ?? 0;
  const add = (rule: string, severity: Fact['severity'], group: Fact['group'], key: string, points = 0, sources = infoSrc) => {
    const f: Fact = { rule, severity, group, title: { key, params: {} }, sources };
    facts.push(f);
    pen.set(f, points);
  };
  if (active(ia.mint_authority)) add('R01', 'warn', 'creator', 'fact.mint_authority_active', PENALTY.R01);
  if (active(ia.freeze_authority)) add('R02', 'critical', 'creator', 'fact.freeze_authority_active', PENALTY.critical);
  if (ia.is_honeypot === true) add('R03', 'critical', 'flow', 'fact.honeypot', PENALTY.critical);
  if (str(ia.coingecko_coin_id) && ia.gt_verified === true) add('R20', 'positive', 'context', 'fact.listed_verified');
  const lp = ia.launchpad_details ?? ma.launchpad_details;
  const completed = (lp as { completed?: unknown } | undefined)?.completed;
  if (completed === false) {
    add('R21', 'info', 'context', 'fact.launchpad', 0, ia.launchpad_details ? infoSrc : [{ endpoint: MARKET, fetchedAt: market!.fetchedAt }]);
  }
  const status: TokenStatus = completed === true ? 'GRADUATED' : completed === false ? 'LAUNCHPAD' : 'UNKNOWN';
  const score = Math.max(0, 100 - facts.reduce((s, f) => s + penalty(f), 0));
  const critical = facts.filter((f) => f.severity === 'critical');
  const warn = facts.filter((f) => f.severity === 'warn').sort((a, b) => penalty(b) - penalty(a));
  const level = critical.length || score < LEVEL_DANGER_BELOW ? 'DANGER' : score < LEVEL_CAUTION_BELOW || warn.length ? 'CAUTION' : 'CLEAN';
  const top = critical[0] ?? warn[0];
  const dex = dexOf(pool?.relationships?.dex?.data?.id, dexIds);
  const pa = pool?.attributes ?? {};
  const poolAddr = str(pa.address);
  const out = facts.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical') || penalty(b) - penalty(a));
  return {
    token: {
      mint, name: str(ia.name) ?? str(ma.name) ?? '', symbol: str(ia.symbol) ?? str(ma.symbol) ?? '',
      logoUrl: logoOf(ia.image_url) ?? logoOf(ma.image_url), priceUsd: num(ma.price_usd), change24hPct: null,
      marketCapUsd: num(ma.market_cap_usd), coingeckoCoinId: str(ia.coingecko_coin_id),
      topPool: poolAddr ? { address: poolAddr, dex, reserveUsd: num(pa.reserve_in_usd), createdAt: str(pa.pool_created_at) } : null,
      guardSupported: poolAddr !== null && dex !== 'other',
    },
    verdict: {
      id: `v_${mint.slice(0, 8)}`, mint, level, score, status,
      headline: { key: top ? `headline.${top.title.key.slice('fact.'.length)}` : 'headline.healthy', params: {} },
      facts: out, partial: !market, computedBy: 'SCRY',
      dataAsOf: [info.fetchedAt, market?.fetchedAt].filter((x): x is string => !!x).sort()[0]!, rulesVersion: RULES_VERSION,
    },
    radar: null, // ponytail: radar from the DB is M1 (scry-0ow.34)
    personal: null,
  };
}

export async function xrayRoutes(app: FastifyInstance, opts: { cg?: CgClient; auth: preHandlerAsyncHookHandler; dexIds?: DexIds; budgetMs?: number }) {
  const r = routes.xrayToken;
  app.get<{ Params: { mint: string } }>(r.path, { preHandler: opts.auth }, async (req, reply) => {
    const mint = Address.safeParse(req.params.mint);
    const query = r.query.safeParse(req.query);
    if (!mint.success) return reply.code(400).send(apiError('invalid_mint', 'mint is not a valid address'));
    if (!query.success) return reply.code(400).send(apiError('invalid_query', 'invalid query'));
    if (!opts.cg) return reply.code(503).send(apiError('upstream_not_configured', 'market data source not configured'));
    const [info, market] = await fetchFastSources(opts.cg, mint.data, opts.budgetMs ?? FAST_PATH_BUDGET_MS);
    if (info.status === 'rejected') {
      const e = info.reason as unknown;
      const code = e instanceof CgError ? e.code : 'unknown';
      const gone = (x: PromiseSettledResult<unknown>) => x.status === 'rejected' && x.reason instanceof CgError && x.reason.status === 404;
      if (gone(info) && gone(market)) return reply.code(404).send(apiError('token_not_found', 'token not found'));
      if (code === 'config') return reply.code(503).send(apiError('upstream_not_configured', 'market data source not configured'));
      req.log.warn({ code }, 'xray fast path: token info unavailable');
      return reply.code(code === 'budget' ? 503 : 502).send(apiError('upstream_unavailable', 'market data unavailable'));
    }
    const body = buildXray(mint.data, info.value, market.status === 'fulfilled' ? market.value : undefined, opts.dexIds);
    return reply.send(r.response.parse(body));
  });
}
