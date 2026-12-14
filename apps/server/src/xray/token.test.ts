import { topCalls, memRedis } from './testkit.js';
import { generateKeyPairSync } from 'node:crypto';
import { ApiError, routes } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import { loadConfig } from '../config.js';
import { MINT, tokenInfo } from '../cg/fixtures.js';
import type { DexIds } from './rules.config.js';
import { buildXray } from './token.js';

const TOKEN = 'known-install-token';
const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: generateKeyPairSync('ed25519').privateKey, redis: memRedis() as never, prefix: 't:' } as unknown as AuthDeps;
const nocache: CgCache = { get: async () => null, set: async () => {} };
const poolOf = (dex: string) => ({ type: 'pool', attributes: { address: 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH', reserve_in_usd: '43000', pool_created_at: '2026-12-11T19:30:00Z' }, relationships: { dex: { data: { id: dex } } } });
const marketOf = (dex = 'meteora-damm-v2', extra: Record<string, unknown> = {}) => ({
  data: { attributes: { name: 'Test Token', symbol: 'TEST', price_usd: '151.2', market_cap_usd: null, ...extra } },
  included: [poolOf(dex)],
});
const market = marketOf();
const info = (over: Record<string, unknown> = {}) => ({ data: { attributes: { ...tokenInfo.data.attributes, coingecko_coin_id: 'test-token', ...over } } });
const res = (status: number, body: unknown = {}) => ({ status, headers: { get: () => null }, json: async () => body });

const ADDR = 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL';
function mk(handler: (url: string) => ReturnType<typeof res> | Error | Promise<never>, withKey = true, xray: { dexIds?: DexIds; budgetMs?: number } = {}) {
  const urls: string[] = [];
  const fetch: CgFetch = async (url) => { urls.push(url); const r = await handler(url); if (r instanceof Error) throw r; return r; };
  const cg = new CgClient({ apiKey: withKey ? 'k' : undefined, cache: nocache, governor: new CreditGovernor(1000), fetch, sleep: async () => {} });
  return { app: buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, xray }), urls };
}
const get = (app: ReturnType<typeof mk>['app'], mint: string, qs = '', token: string | null = TOKEN) =>
  app.inject({ method: 'GET', url: `/v1/xray/token/${mint}${qs}`, headers: token ? { 'x-install-token': token } : {} });
const ok = (url: string) => (url.includes('/info') ? res(200, info()) : res(200, market));

const parse = async (app: ReturnType<typeof mk>['app'], qs = '') => routes.xrayToken.response.parse((await get(app, MINT, qs)).json());
const infoOnly = (over: Record<string, unknown>) => (u: string) => (u.includes('/info') ? res(200, info(over)) : res(200, market));
const errOf = (r: { statusCode: number; json(): unknown }) => [r.statusCode, ApiError.parse(r.json()).error.code];

describe('GET /v1/xray/token/:mint', () => {
  it('returns a verdict that parses with the route schema, every fact sourced', async () => {
    const { app, urls } = mk(ok);
    const body = await parse(app);
    expect(body.verdict).toMatchObject({ level: 'CLEAN', score: 100, partial: true, mint: MINT, headline: { key: 'headline.healthy', params: {} } });
    expect(body.verdict.facts.map((f) => f.rule)).toEqual(['R20']);
    expect(body.verdict.facts[0]!.title.key).toBe('fact.listed_verified');
    expect(body.verdict.facts.every((f) => f.sources.length > 0)).toBe(true);
    expect(body.token).toMatchObject({ symbol: 'TEST', priceUsd: 151.2, guardSupported: true });
    expect(urls).toHaveLength(3); // info, market and the ahead-of-time top_traders
    expect(topCalls(urls)).toHaveLength(1);
  });

  it('R01-R03: active authorities and honeypot give facts, DANGER, headline from the top fact', async () => {
    const v = (await parse(mk(infoOnly({ mint_authority: ADDR, freeze_authority: 'yes', is_honeypot: true })).app)).verdict;
    expect(v.level).toBe('DANGER');
    expect(v.facts.map((f) => f.title.key)).toEqual(['fact.freeze_authority_active', 'fact.honeypot', 'fact.mint_authority_active', 'fact.listed_verified']);
    expect(v.headline.key).toBe('headline.freeze_authority_active');
    expect(v.score).toBe(0);
  });

  it('a logo that is not an absolute URL (missing.png) becomes null instead of failing the response', async () => {
    const body = await parse(mk(infoOnly({ image_url: 'missing.png' })).app);
    expect(body.token.logoUrl).toBeNull();
  });

  it('one critical rule alone is DANGER; a mint authority alone is CAUTION', async () => {
    const d = (await parse(mk(infoOnly({ freeze_authority: 'yes' })).app)).verdict;
    expect([d.level, d.score]).toEqual(['DANGER', 35]);
    const c = (await parse(mk(infoOnly({ mint_authority: ADDR })).app)).verdict;
    expect([c.level, c.score, c.headline.key]).toEqual(['CAUTION', 75, 'headline.mint_authority_active']);
  });

  it("'no', null and unknown values of authorities give no fact", async () => {
    for (const v of ['no', null, 'unknown', '']) {
      const r = (await parse(mk(infoOnly({ mint_authority: v, freeze_authority: v })).app)).verdict;
      expect(r.facts.map((f) => f.rule)).toEqual(['R20']);
      expect(r.level).toBe('CLEAN');
    }
  });

  it('R20 needs a CoinGecko coin id and gt_verified', async () => {
    for (const over of [{ coingecko_coin_id: null }, { gt_verified: false }]) {
      expect((await parse(mk(infoOnly(over)).app)).verdict.facts).toEqual([]);
    }
  });

  it('R21: unfinished bonding curve gives LAUNCHPAD and an info fact', async () => {
    const v = (await parse(mk(infoOnly({ launchpad_details: { completed: false } })).app)).verdict;
    expect(v.status).toBe('LAUNCHPAD');
    expect(v.facts.find((f) => f.rule === 'R21')).toMatchObject({ severity: 'info', title: { key: 'fact.launchpad' } });
    const m = (await parse(mk((u) => (u.includes('/info') ? res(200, info()) : res(200, marketOf('pump-fun', { launchpad_details: { completed: false } })))).app)).verdict;
    expect(m.status).toBe('LAUNCHPAD');
    expect((await parse(mk(infoOnly({ launchpad_details: { completed: true } })).app)).verdict.status).toBe('GRADUATED');
  });

  it('dex mapping is by exact id: pump-fun is other, no guard; env override works', async () => {
    const t = async (dex: string, ids?: DexIds) => (await parse(mk((u) => (u.includes('/info') ? res(200, info()) : res(200, marketOf(dex))), true, { dexIds: ids }).app)).token;
    expect(await t('pump-fun')).toMatchObject({ topPool: { dex: 'other' }, guardSupported: false });
    expect(await t('pumpswap')).toMatchObject({ topPool: { dex: 'pumpswap' }, guardSupported: true });
    expect(await t('custom-dex', { damm_v2: 'custom-dex' })).toMatchObject({ topPool: { dex: 'damm_v2' }, guardSupported: true });
    expect(await t('meteora-damm-v2', { damm_v2: 'custom-dex' })).toMatchObject({ topPool: { dex: 'other' } });
  });

  it('CG_DEX_IDS is validated at start', () => {
    const env = { DATABASE_URL: 'x', REDIS_URL: 'y' };
    expect(loadConfig({ ...env, CG_DEX_IDS: '{"pumpswap":"p"}' }).CG_DEX_IDS).toEqual({ pumpswap: 'p' });
    expect(() => loadConfig({ ...env, CG_DEX_IDS: 'nope' })).toThrow('CG_DEX_IDS');
    expect(() => loadConfig({ ...env, CG_DEX_IDS: '{"x":1}' })).toThrow('CG_DEX_IDS');
  });

  it('sources carry the real fetch time, also on a cache hit', async () => {
    const m = new Map<string, string>();
    const cache: CgCache = { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } };
    let t = Date.parse('2026-12-12T10:00:00Z');
    const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(1000), fetch: async (u) => ok(u), now: () => t });
    const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg });
    await get(app, MINT);
    await new Promise((r) => setImmediate(r));
    t += 60_000;
    const v = (await parse(app)).verdict;
    expect(v.facts[0]!.sources[0]!.fetchedAt).toBe('2026-12-12T10:00:00.000Z');
    expect(v.dataAsOf).toBe('2026-12-12T10:00:00.000Z');
  });

  it('market source failing gives partial: true with rules evaluated', async () => {
    const body = await parse(mk((u) => (u.includes('/info') ? res(200, info({ freeze_authority: 'yes' })) : res(500))).app);
    expect(body.verdict).toMatchObject({ partial: true, level: 'DANGER' });
    expect(body.token).toMatchObject({ priceUsd: null, topPool: null, symbol: 'TEST' });
  });

  it('info source failing is 502, no verdict', async () => {
    expect(errOf(await get(mk((u) => (u.includes('/info') ? res(500) : res(200, market))).app, MINT))).toEqual([502, 'upstream_unavailable']);
  });

  it('a source slower than the fast-path budget counts as failed', async () => {
    const never = () => new Promise<never>(() => {});
    const slowMarket = mk((u) => (u.includes('/info') ? res(200, info()) : never()), true, { budgetMs: 10 });
    expect((await parse(slowMarket.app)).verdict.partial).toBe(true);
    const slowInfo = mk((u) => (u.includes('/info') ? never() : res(200, market)), true, { budgetMs: 10 });
    expect(errOf(await get(slowInfo.app, MINT))).toEqual([502, 'upstream_unavailable']);
  });

  it('both sources 404 is 404 token_not_found', async () => {
    expect(errOf(await get(mk(() => res(404)).app, MINT))).toEqual([404, 'token_not_found']);
  });

  it('missing COINGECKO_API_KEY is 503 ApiError, not 500', async () => {
    expect(errOf(await get(mk(ok, false).app, MINT))).toEqual([503, 'upstream_not_configured']);
  });

  it('invalid mint or query is 400 ApiError; no install token is 401', async () => {
    const { app, urls } = mk(ok);
    expect(errOf(await get(app, 'not-a-mint'))).toEqual([400, 'invalid_mint']);
    expect(errOf(await get(app, MINT, '?wallet=zzz'))).toEqual([400, 'invalid_query']);
    expect((await get(app, MINT, '', null)).statusCode).toBe(401);
    expect(urls).toHaveLength(0);
  });
});

describe('fast verdict: provisional, no pool, established assets', () => {
  const at = '2026-12-12T00:00:00.000Z';
  const noPool = { data: { attributes: { name: 'Test Token', symbol: 'TEST' } }, included: [] };
  const risky = { mint_authority: ADDR, freeze_authority: 'yes' };
  const answer = async (over: Record<string, unknown>, mkt: unknown = marketOf('meteora-damm-v2', { market_cap_usd: '50000000' })) =>
    (await parse(mk((u) => (u.includes('/info') ? res(200, info({ ...risky, ...over })) : res(200, mkt))).app)).verdict;

  it('buildXray keeps its own meaning of partial: false when every source arrived', () => {
    expect(buildXray(MINT, { data: info(), fetchedAt: at }, { data: market, fetchedAt: at }).verdict.partial).toBe(false);
  });

  it('no top pool in the market document: R22 critical, DANGER, on the fast route too', async () => {
    const v = (await parse(mk((u) => (u.includes('/info') ? res(200, info()) : res(200, noPool))).app)).verdict;
    expect([v.level, v.headline.key, v.partial]).toEqual(['DANGER', 'headline.no_liquidity_pool', true]);
    expect(v.facts.find((f) => f.rule === 'R22')).toMatchObject({ severity: 'critical', group: 'liquidity', title: { key: 'fact.no_liquidity_pool', params: {} }, sources: [{ endpoint: 'onchain/networks/solana/tokens/{a}?include=top_pools' }] });
  });

  it('with a pool, or with no market document at all, there is no R22', async () => {
    expect((await parse(mk(ok).app)).verdict.facts.map((f) => f.rule)).not.toContain('R22');
    const v = (await parse(mk((u) => (u.includes('/info') ? res(200, info()) : res(500))).app)).verdict;
    expect(v.facts.map((f) => f.rule)).not.toContain('R22');
  });

  it('established token (listed, verified, cap >= 50M): R01 and R02 are info without penalty, CLEAN 100', async () => {
    const v = await answer({});
    expect([v.level, v.score, v.headline.key]).toEqual(['CLEAN', 100, 'headline.healthy']);
    expect(v.facts.filter((f) => f.rule === 'R01' || f.rule === 'R02').map((f) => [f.rule, f.severity, f.title.key])).toEqual([['R01', 'info', 'fact.mint_authority_active'], ['R02', 'info', 'fact.freeze_authority_active']]);
  });

  it.each([
    ['cap one below the minimum', { }, marketOf('meteora-damm-v2', { market_cap_usd: '49999999' })],
    ['no coin id', { coingecko_coin_id: null }, undefined],
    ['not gt_verified', { gt_verified: false }, undefined],
    ['null market cap', {}, marketOf()],
    ['no market document', {}, 'none'],
  ])('not established (%s): the structural rules score as before', async (_n, over, mkt) => {
    const v = mkt === 'none'
      ? (await parse(mk((u) => (u.includes('/info') ? res(200, info(risky)) : res(500))).app)).verdict
      : await answer(over, mkt);
    expect([v.level, v.headline.key]).toEqual(['DANGER', 'headline.freeze_authority_active']);
    expect(v.facts.find((f) => f.rule === 'R02')!.severity).toBe('critical');
  });

  it('established tokens are still DANGER for a honeypot flag or a missing pool', async () => {
    expect((await answer({ is_honeypot: true })).level).toBe('DANGER');
    const noPoolCap = { data: { attributes: { name: 'T', symbol: 'T', market_cap_usd: '50000000' } }, included: [] };
    const v = await answer({}, noPoolCap);
    expect([v.level, v.headline.key]).toEqual(['DANGER', 'headline.no_liquidity_pool']);
  });
});

describe('buildXray with a malformed market document', () => {
  const at = '2026-12-12T00:00:00.000Z';
  const verdict = (m: unknown) => buildXray(MINT, { data: info(), fetchedAt: at }, { data: m, fetchedAt: at });
  it.each([['body null', null], ['included is a number', { data: { attributes: {} }, included: 3 }], ['no attributes', { data: {} }]])('%s: partial, no price, no pool', (_n, m) => {
    const r = verdict(m);
    expect([r.verdict.partial, r.token.priceUsd, r.token.topPool]).toEqual([true, null, null]);
  });
  it('a well-formed market document is not partial', () => {
    expect(verdict(market).verdict.partial).toBe(false);
  });
});
