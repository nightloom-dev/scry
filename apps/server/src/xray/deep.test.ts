import { readFileSync } from 'node:fs';
import { ApiError, routes } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { CgClient, CreditGovernor, type CgCache } from '../cg/client.js';
import { loadCandidates } from './clones.js';
import { RANGE_FROM_SLACK_SEC, RANGE_LAG_MARGIN_SEC, RANGE_WINDOW_SEC } from './rules.config.js';
import { DEV, MINT, expectKeys, flowDoc, trade, NOW, OTHER, TOKEN, addr, ago, appWith, chartDoc, getJson, holdersDoc, infoDoc, liqDoc, marketDoc, memRwa, pnlDoc, poolAttrs, poolDoc, priceDoc, searchDoc, splMint, fake, tradersDoc, bearer, WALLET, tradesDoc, withOver, healthy, type Table } from './testkit.js';
import type { RwaStore } from './rwa.store.js';
import { authMint, token22 } from './token2022.fixture.js';

const ADR_0024_KEYS = ['liveFlow']; // ADR-0024: fed by the trades override in the shape test
const ADR_0024_TOKEN = ['price1h'];
const url = `/v1/xray/token/${MINT}/deep`;
const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const run = async (over: Table = [], x: Parameters<typeof appWith>[1] = {}) => {
  const { app, urls } = appWith(withOver(over), { mintAccount: splMint, ...x });
  const r = await getJson(app, url);
  return { ...r, urls, v: r.body.verdict as { level: string; score: number; partial: boolean; status: string; headline: { key: string; params: Record<string, unknown> }; facts: Array<{ rule: string; severity: string; title: { key: string; params: Record<string, unknown> }; sources: Array<{ endpoint: string; fetchedAt: string }> }> } };
};
const rules = (r: { v: { facts: Array<{ rule: string }> } }) => r.v.facts.map((f) => f.rule);
const fact = (r: Awaited<ReturnType<typeof run>>, rule: string) => r.v.facts.find((f) => f.rule === rule);
const re = (s: string) => new RegExp(s);
const cg3 = (doc: unknown) => new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch: fake(withOver([[re('search/pools'), doc]])).fetch, sleep: async () => {} });

describe('GET /v1/xray/token/:mint/deep: baseline and contract', () => {
  it('a healthy token: CLEAN 100, nothing partial, parses with the route schema, change24hPct from the price endpoint', async () => {
    const r = await run();
    expect(r.status).toBe(200);
    const body = routes.xrayTokenDeep.response.parse(r.body);
    expect(body.verdict).toMatchObject({ level: 'CLEAN', score: 100, partial: false, rulesVersion: 'r2', headline: { key: 'headline.healthy' }, facts: [] });
    expect(body.token).toMatchObject({ change24hPct: 5, priceUsd: 0.5, guardSupported: true });
    expect(body.radar).toBeNull();
    expect(body.personal).toBeNull();
  });

  it('matches the shape of the shared fixture (token, verdict and fact keys)', async () => {
    const fx = JSON.parse(readFileSync(new URL('../../../../packages/shared/fixtures/xrayTokenDeep.danger.json', import.meta.url), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 240 }])], [re('top_traders'), tradersDoc([[100, 90], [100, 90], [100, 90], [100, 10], [100, 10]])],
      [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, coin: 'giga', reserve: 2_500_000, ageSec: 86_400 * 80 }])], [re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: ago(10_800) })],
      [new RegExp(`/tokens/${MINT}/trades`), flowDoc([trade('buy', 100, 60), trade('sell', 50, 30)])]]); // feeds liveFlow (ADR-0024)
    expectKeys(r.body.token, fx.token, ADR_0024_TOKEN, 'token');
    expectKeys(r.body, fx, ADR_0024_KEYS, 'body');
    expect(Object.keys(r.body.verdict).sort()).toEqual(Object.keys(fx.verdict).sort());
    for (const rule of ['R07', 'R09', 'R11', 'R12']) {
      const mine = fact(r, rule)!;
      const theirs = fx.verdict.facts.find((f: { rule: string }) => f.rule === rule);
      expect(Object.keys(mine).sort(), rule).toEqual(expect.arrayContaining(Object.keys(theirs).filter((k) => k !== 'actors' || mine.severity)));
      expect(mine.title.key).toBe(theirs.title.key);
      // the fixture still has the pre-ADR-0016 "age": "3h"; the contract now is integer seconds
      for (const k of Object.keys(theirs.title.params)) expect(typeof mine.title.params[k], `${rule}.${k}`).toBe(k === 'age' ? 'number' : typeof theirs.title.params[k]);
    }
    expect(r.v.headline.key).toBe(fx.verdict.headline.key);
    expect(Object.keys(r.v.headline.params).sort()).toEqual(Object.keys(fx.verdict.headline.params).sort());
    expect(r.v.status).toBe('CLONE');
    expect(r.v.level).toBe('DANGER');
  });

  it('ADR-0016: every ago/age text param of a verdict, headline and clone fact included, is an integer even from fractional timestamps', async () => {
    const frac = new Date(NOW - 10_800_500).toISOString(); // not a whole second
    const r = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 240.4 }])], [re('top_traders'), tradersDoc([[100, 90], [100, 90], [100, 90], [100, 10], [100, 10]])],
      [re(`/tokens/${MINT}/trades`), tradesDoc([{ kind: 'sell', usd: 300_000, secAgo: 90.6 }])], [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, coin: 'giga', reserve: 2_500_000, ageSec: 86_400 * 80 }])],
      [re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: frac })], [new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, { pool_created_at: frac })]]);
    expect(r.v.status).toBe('CLONE');
    const timed = [...r.v.facts.map((f) => f.title.params), r.v.headline.params].flatMap((p) => Object.entries(p).filter(([k]) => k === 'ago' || k === 'age'));
    expect(timed.map(([k]) => k)).toEqual(expect.arrayContaining(['ago', 'age']));
    for (const [k, v] of timed) expect(Number.isInteger(v), `${k}=${String(v)}`).toBe(true);
  });
  it('ADR-0016: relative time params (ago, age) are integer seconds, never formatted strings', async () => {
    const r = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 240 }])], [re('top_traders'), tradersDoc([[100, 90], [100, 90], [100, 90], [100, 10], [100, 10]])],
      [re(`/tokens/${MINT}/trades`), tradesDoc([{ kind: 'sell', usd: 300_000, secAgo: 90 }])], [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, coin: 'giga', reserve: 2_500_000 }])],
      [re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: ago(10_800) })]]);
    const timed = [...r.v.facts.map((f) => f.title.params), r.v.headline.params].flatMap((p) => Object.entries(p).filter(([k]) => k === 'ago' || k === 'age'));
    expect(timed.length).toBeGreaterThanOrEqual(4);
    for (const [k, v] of timed) expect(Number.isInteger(v), `${k}=${String(v)}`).toBe(true);
    expect(fact(r, 'R07')!.title.params.ago).toBe(240);
    expect(fact(r, 'R09')!.title.params.age).toBe(10_800);
    expect(fact(r, 'R06')!.title.params.ago).toBe(90);
  });

  it('every fact carries sources with the endpoint and the fetch time', async () => {
    const r = await run([[re('top_holders'), holdersDoc([30, 20])], [re('/info'), infoDoc({ gt_score: 10 })]]);
    expect(rules(r)).toEqual(expect.arrayContaining(['R04', 'R15']));
    for (const f of r.v.facts) for (const s of f.sources) { expect(s.endpoint).toMatch(/^(onchain|rwas|rpc)/); expect(s.fetchedAt).toBe(new Date(NOW).toISOString()); }
    expect(fact(r, 'R04')!.sources[0]!.endpoint).toBe('onchain/networks/solana/tokens/{a}/top_holders');
  });

  it('sources carry the real fetch time of a cached answer', async () => {
    const m = new Map<string, string>();
    const cache: CgCache = { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } };
    let t = NOW;
    const { app } = appWith(withOver([[re('top_holders'), holdersDoc([60])]]), { mintAccount: splMint }, true, cache, () => t);
    await getJson(app, url);
    await new Promise((r) => setImmediate(r));
    t += 60_000;
    const r = await getJson(app, url);
    expect(r.body.verdict.facts.find((x: { rule: string }) => x.rule === 'R04').sources[0].fetchedAt).toBe(new Date(NOW).toISOString());
  });
});

describe('deep rules: each fires and does not fire', () => {
  it('R04 top-10 concentration without pool addresses', async () => {
    expect(fact(await run([[re('top_holders'), holdersDoc([20, 10, 10, 10, 5])]]), 'R04')).toMatchObject({ severity: 'warn', title: { key: 'fact.top10_concentrated', params: { pct: 55 } } });
    const mid = await run([[re('top_holders'), holdersDoc([20, 10])]]);
    expect(fact(mid, 'R04')!.title.params.pct).toBe(30);
    expect(mid.v.score).toBe(90);
    expect(rules(await run([[re('top_holders'), holdersDoc([29])]]))).not.toContain('R04');
    // 40% sits in a labelled pool: the people hold 10%
    expect(rules(await run([[re('top_holders'), holdersDoc([40, 10], (i) => (i === 0 ? 'Raydium Pool' : null))]]))).not.toContain('R04');
  });

  it('R04: the live pool label "LP" is not a person; lookalike labels are', async () => {
    const lp = (label: string) => run([[re('top_holders'), holdersDoc([89.9, 1.5, 1.2, 1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4], (i) => (i === 0 ? label : null))]]);
    // live shape: the pool holds 89.9%, the people below hold 7.6% together
    for (const l of ['LP', 'lp', 'Raydium LP']) expect(rules(await lp(l))).not.toContain('R04');
    for (const l of ['help', 'Kelp', 'ALPHA', 'LP2']) expect(rules(await lp(l))).toContain('R04');
    // a truly concentrated distribution still fires next to an LP row
    const conc = await run([[re('top_holders'), holdersDoc([80, 30, 25, 5], (i) => (i === 0 ? 'LP' : null))]]);
    expect(fact(conc, 'R04')!.title.params.pct).toBe(60);
  });

  it('R05 creator holding: > 10% -15, > 5% -7, otherwise nothing', async () => {
    expect((await run([[re('/info'), infoDoc({ developer_holding_percentage: 12 })]])).v.score).toBe(85);
    expect((await run([[re('/info'), infoDoc({ developer_holding_percentage: 6 })]])).v.score).toBe(93);
    expect(rules(await run([[re('/info'), infoDoc({ developer_holding_percentage: 5 })]]))).not.toContain('R05');
  });

  it('R06 creator sold more than 20% of the position within 30 minutes', async () => {
    const r = await run([[re(`/tokens/${MINT}/trades`), tradesDoc([{ kind: 'sell', usd: 40_000, secAgo: 600 }])]]);
    expect(fact(r, 'R06')).toMatchObject({ severity: 'critical', title: { key: 'fact.creator_sold', params: { usd: 40_000, ago: 600 } } });
    expect(r.v.level).toBe('DANGER');
    expect(rules(await run([[re(`/tokens/${MINT}/trades`), tradesDoc([{ kind: 'sell', usd: 100, secAgo: 600 }])]]))).not.toContain('R06'); // 1% of the position
    expect(rules(await run([[re(`/tokens/${MINT}/trades`), tradesDoc([{ kind: 'sell', usd: 40_000, secAgo: 3600 }])]]))).not.toContain('R06'); // too old
    expect(rules(await run([[re(`/tokens/${MINT}/trades`), tradesDoc([{ kind: 'sell', usd: 40_000, secAgo: 60, from: addr(1) }])]]))).not.toContain('R06'); // not the creator
  });

  it('R07 liquidity removal: >= 20% critical, >= 10% warn -15, none otherwise', async () => {
    const crit = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 300 }])]]);
    expect(fact(crit, 'R07')).toMatchObject({ severity: 'critical', title: { params: { usd: 100_000, pct: 33, ago: 300 } } });
    expect(fact(crit, 'R07')).toHaveProperty('actors', [{ address: DEV, role: 'creator' }]);
    const warn = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 25_000, secAgo: 300 }])]]);
    expect(fact(warn, 'R07')!.severity).toBe('warn');
    expect(warn.v.score).toBe(85);
    expect(rules(await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 5_000, secAgo: 300 }])]]))).not.toContain('R07');
    expect(rules(await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 7200 }])]]))).not.toContain('R07');
    expect(rules(await run([[re('liquidity_events'), liqDoc([{ kind: 'add', usd: 100_000, secAgo: 300 }])]]))).not.toContain('R07');
  });

  it('R07 is not requested for a pool outside PumpSwap and DAMM v2', async () => {
    const r = await run([[new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, {}, 'pump-fun')]]);
    expect(r.urls.some((u) => u.includes('liquidity_events'))).toBe(false);
    expect(r.v.partial).toBe(false);
  });

  it('R08 unlocked liquidity only on DAMM v2', async () => {
    const low = poolDoc({ locked_liquidity_percentage: '20' });
    expect(fact(await run([[re('/pools/[^/?]+\\?'), low]]), 'R08')).toMatchObject({ severity: 'warn', title: { params: { pct: 20 } } });
    expect(rules(await run([[re('/pools/[^/?]+\\?'), low], [new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, {}, 'pumpswap')]]))).not.toContain('R08');
    expect(rules(await run())).not.toContain('R08');
  });

  it('R09 young pool: < 1 h -10, < 24 h -5, older nothing', async () => {
    const at = (sec: number) => [[re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: ago(sec) })]] as Table;
    expect((await run(at(1800))).v.score).toBe(90);
    expect((await run(at(18_000))).v.score).toBe(95);
    expect(rules(await run(at(90_000)))).not.toContain('R09');
  });

  it('R10 thin liquidity: < $10k -15, < $50k -5, otherwise nothing', async () => {
    const at = (usd: string) => [[re('/pools/[^/?]+\\?'), poolDoc({ reserve_in_usd: usd })]] as Table;
    expect((await run(at('5000'))).v.score).toBe(85);
    expect((await run(at('30000'))).v.score).toBe(95);
    expect(rules(await run(at('60000')))).not.toContain('R10');
  });

  it('R11 clone: critical, status CLONE; the original gets ORIGINAL and no fact; ambiguity is an info fact', async () => {
    const orig = { a: OTHER, coin: 'giga', reserve: 2_500_000, ageSec: 86_400 * 80 };
    const clone = await run([[re('search/pools'), searchDoc([{ a: MINT }, orig])]]);
    expect(fact(clone, 'R11')).toMatchObject({ severity: 'critical', title: { key: 'fact.clone', params: { symbol: 'GIGA', count: 2 } } });
    expect(clone.v).toMatchObject({ status: 'CLONE', level: 'DANGER', headline: { key: 'headline.clone' } });
    expect(rules(await run([[re('search/pools'), searchDoc([{ a: MINT }])]]))).not.toContain('R11');
    const weak = [re(`/tokens/${OTHER}/info`), infoDoc({ holders: { count: 5 } })] as [RegExp, unknown];
    const first = await run([weak, [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, reserve: 100 }])], [re('/info'), infoDoc({ coingecko_coin_id: 'giga', gt_verified: true })]]);
    expect(rules(first)).not.toContain('R11');
    expect(first.v.status).toBe('ORIGINAL');
    const amb = await run([[re('search/pools'), searchDoc([{ a: MINT, coin: 'a' }, { a: OTHER, coin: 'b' }])], [re('/info'), infoDoc({ coingecko_coin_id: 'a' })]]);
    expect(fact(amb, 'R11')).toMatchObject({ severity: 'info', title: { key: 'fact.clone_ambiguous' } });
    expect(amb.v.level).not.toBe('DANGER');
    // other symbols are not clones
    expect(rules(await run([[re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, symbol: 'OTHER', coin: 'x', reserve: 9e6 }])]]))).not.toContain('R11');
  });

  it('R12 three of five top traders sold >= 80%', async () => {
    expect(fact(await run([[re('top_traders'), tradersDoc([[100, 80], [100, 95], [100, 100], [100, 10], [100, 0]])]]), 'R12')).toMatchObject({ severity: 'warn', title: { params: { k: 3, n: 5 } } });
    expect(rules(await run([[re('top_traders'), tradersDoc([[100, 80], [100, 95], [100, 79], [100, 10], [100, 0]])]]))).not.toContain('R12');
  });

  it('R13 price up over 30% while holders fall', async () => {
    const down = chartDoc([[0, 800], [90_000, 900]]);
    expect(fact(await run([[re('token_price'), priceDoc(40)], [re('holders_chart'), down]]), 'R13')).toMatchObject({ severity: 'warn', title: { params: { pct: 40, from: 900, to: 800 } } });
    expect(rules(await run([[re('token_price'), priceDoc(40)]]))).not.toContain('R13'); // holders growing
    expect(rules(await run([[re('token_price'), priceDoc(10)], [re('holders_chart'), down]]))).not.toContain('R13');
  });

  it('R14 sellers at least 2.5x buyers with net outflow; missing breakdown skips the rule and says partial', async () => {
    const tx = { transactions: { m5: { buyers: 5, sellers: 15 } } };
    expect(rules(await run([[re('/pools/[^/?]+\\?'), poolDoc({ ...tx, buy_volume_usd: { m5: '10' }, sell_volume_usd: { m5: '90' } })]]))).toContain('R14');
    expect(rules(await run([[re('/pools/[^/?]+\\?'), poolDoc({ ...tx, buy_volume_usd: { m5: '90' }, sell_volume_usd: { m5: '10' } })]]))).not.toContain('R14');
    const noBreakdown = await run([[re('/pools/[^/?]+\\?'), poolDoc({ ...tx, buy_volume_usd: undefined, sell_volume_usd: undefined })]]);
    expect(rules(noBreakdown)).not.toContain('R14');
    expect(noBreakdown.v.partial).toBe(true);
  });

  it('R15 low gt_score', async () => {
    expect(fact(await run([[re('/info'), infoDoc({ gt_score: 49 })]]), 'R15')).toMatchObject({ severity: 'warn', title: { params: { score: 49 } } });
    expect(rules(await run([[re('/info'), infoDoc({ gt_score: 50 })]]))).not.toContain('R15');
  });

  it('R16 serial launcher: three tokens with sells and no buys', async () => {
    const some = (n: number) => pnlDoc([...Array.from({ length: n }, () => ({ buys: 0, sells: 4 })), { buys: 3, sells: 3 }]);
    expect(fact(await run([[re('/pnl'), some(3)]]), 'R16')).toMatchObject({ severity: 'warn', title: { params: { count: 3 } } });
    expect(rules(await run([[re('/pnl'), some(2)]]))).not.toContain('R16');
  });

  it('R17 Token-2022 extensions are critical; a plain mint is clean; an unreadable account is partial', async () => {
    const t22 = (flagged: boolean) => async () => ({ owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', dataB64: flagged ? token22('permanent_delegate') : token22() });
    const bad = await run([], { mintAccount: t22(true) });
    expect(fact(bad, 'R17')).toMatchObject({ severity: 'critical', title: { key: 'fact.token_extension_risk', params: { list: 'permanent_delegate' } } });
    expect(fact(bad, 'R17')!.sources[0]!.endpoint).toBe('rpc:getAccountInfo');
    expect(rules(await run([], { mintAccount: t22(false) }))).not.toContain('R17');
    const gone = await run([], { mintAccount: async () => null });
    expect([rules(gone).includes('R17'), gone.v.partial]).toEqual([false, true]);
    const none = await run([], { mintAccount: undefined });
    expect(none.v.partial).toBe(true);
  });

  it('a token on the quote side of its top pool: R14 and R18 read the base token, so they are not evaluated and nothing is partial', async () => {
    const withBase = (base: string, over: Record<string, unknown> = {}) => {
      const d = marketDoc(over);
      (d.included[0]!.relationships as Record<string, unknown>).base_token = { data: { id: `solana_${base}` } };
      return d;
    };
    const market = (base: string, over: Record<string, unknown> = {}): Table => [[re(`/tokens/${MINT}\\?`), withBase(base, over)]];
    const dump = poolDoc({ transactions: { m5: { buyers: 5, sellers: 15 } }, buy_volume_usd: { m5: '10' }, sell_volume_usd: { m5: '90' }, reserve_in_usd: '8000' });
    const pool: Table = [[re('/pools/[^/?]+\\?'), dump]];
    const base = await run([...market(MINT), ...pool]);
    expect(rules(base)).toEqual(expect.arrayContaining(['R14', 'R10'])); // the base side reads its own pool, as before
    expect(base.urls.some((u) => u.includes('trades/range'))).toBe(true);
    const quote = await run([...market(OTHER), ...pool, [re('trades/range'), 500]]);
    expect(rules(quote)).toContain('R10'); // an ordinary token keeps the pool rules that describe the pool itself
    expect(rules(quote)).not.toContain('R14');
    expect(quote.urls.some((u) => u.includes('trades/range'))).toBe(false);
    expect(quote.v.partial).toBe(false);
    // an established token on the quote side (USDC in another token's pool): no pool rule at all, a failed pool source is not a gap
    const listed: Table = [[re(`tokens/${MINT}/info`), infoDoc({ coingecko_coin_id: 'giga', gt_verified: true })]];
    const est = await run([...listed, ...market(OTHER, { market_cap_usd: '60000000' }), ...pool]);
    expect(rules(est).filter((r) => ['R07', 'R08', 'R09', 'R10', 'R14', 'R18'].includes(r))).toEqual([]);
    const estNoPool = await run([...listed, ...market(OTHER, { market_cap_usd: '60000000' }), [re('/pools/[^/?]+\\?'), 500]]);
    expect([estNoPool.v.partial, estNoPool.v.level]).toEqual([false, 'CLEAN']);
    const estBase = await run([...listed, ...market(MINT, { market_cap_usd: '60000000' }), ...pool]);
    expect(rules(estBase)).toEqual(expect.arrayContaining(['R14', 'R10'])); // an established token on the base side is scored as before
    const estDump = await run([...listed, ...market(OTHER, { market_cap_usd: '60000000' }), ...pool, [re(`/tokens/${MINT}/trades`), tradesDoc([{ kind: 'sell', usd: 300_000, secAgo: 90 }])]]);
    expect(fact(estDump, 'R06')?.severity).toBe('critical'); // R06 reads the token's own trades, not the pool: it counts on either side
    // no base token in the document, or an id that is not a Solana address: the side is unknown, scored as before
    for (const m of [[[re(`/tokens/${MINT}\\?`), marketDoc({ market_cap_usd: '60000000' })]] as Table, market(`0x${OTHER}`, { market_cap_usd: '60000000' })]) {
      expect(rules(await run([...listed, ...m, ...pool]))).toEqual(expect.arrayContaining(['R14', 'R10']));
    }
  });

  it('R18 bundle: first-two-slot buyers hold >= 20% of supply', async () => {
    const buys = (rows: Array<[number, string]>) => tradesDoc(rows.map(([slot, from]) => ({ kind: 'buy', secAgo: 800_000, from, out: 120_000_000, slot })));
    const bundle = await run([[re('trades/range'), buys([[100, addr(1)], [100, addr(2)], [101, addr(3)], [140, addr(4)]])]]);
    expect(fact(bundle, 'R18')).toMatchObject({ severity: 'warn', title: { params: { pct: 36, wallets: 3 } } });
    expect(rules(await run([[re('trades/range'), buys([[100, addr(1)], [150, addr(2)], [200, addr(3)]])]]))).not.toContain('R18');
    const units = await run([[re('trades/range'), tradesDoc([{ kind: 'buy', secAgo: 800_000, from: addr(1), out: 5e12, slot: 1 }])]]);
    expect([rules(units).includes('R18'), units.v.partial]).toEqual([false, true]);
  });

  it('R20 listed and verified is a positive fact; R21 unfinished bonding curve gives status LAUNCHPAD', async () => {
    const r = await run([[re('/info'), infoDoc({ coingecko_coin_id: 'giga', gt_verified: true, launchpad_details: { completed: false } })], [re('search/pools'), searchDoc([{ a: MINT }])]]);
    expect(rules(r)).toEqual(expect.arrayContaining(['R20', 'R21']));
    expect(r.v.status).toBe('LAUNCHPAD');
  });

  it('R19 (Crowd Radar) is not evaluated here: radar stays null', async () => {
    expect((await run()).body.radar).toBeNull();
  });
});

describe('deep path: partial and errors', () => {
  const sources: Array<[string, RegExp]> = [['price', re('token_price')], ['top_holders', re('top_holders')], ['top_traders', re('top_traders')], ['holders_chart', re('holders_chart')],
    ['pool', re('/pools/[^/?]+\\?')], ['liquidity_events', re('liquidity_events')], ['token trades', re(`/tokens/${MINT}/trades`)], ['creator pnl', re('/pnl')], ['trades/range', re('trades/range')], ['search', re('search/pools')]];
  for (const [name, pattern] of sources) {
    it(`${name} failing gives partial: true and still a verdict`, async () => {
      const r = await run([[pattern, 500]]);
      expect(r.status).toBe(200);
      expect(r.v.partial).toBe(true);
      expect(routes.xrayTokenDeep.response.parse(r.body).verdict.level).toBe('CLEAN');
    });
  }

  it('a malformed document (wrong shape) skips the rule and says partial, never 500', async () => {
    for (const [pattern, body] of [[re('top_holders'), { data: 'nope' }], [re('top_traders'), []], [re('holders_chart'), { data: { attributes: { token_holders_list: 3 } } }], [re('liquidity_events'), { data: {} }], [re('search/pools'), 'x']] as Array<[RegExp, unknown]>) {
      const r = await run([[pattern, body]]);
      expect([r.status, r.v.partial]).toEqual([200, true]);
    }
  });

  it('a source slower than the deep budget counts as failed; the answer still comes within the budget', async () => {
    const t0 = Date.now();
    const r = await run([[re('top_holders'), 'hang'], [re('top_traders'), tradersDoc([[100, 100], [100, 100], [100, 100], [100, 100], [100, 100]])]], { deepBudgetMs: 150 });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.v.partial).toBe(true);
    expect(rules(r)).toContain('R12'); // the other sources were still used
  });

  it('market failing is partial; info failing is 502 with no verdict; both 404 is 404; no key is 503; bad mint is 400; no token is 401', async () => {
    expect((await run([[new RegExp(`/tokens/${MINT}\\?`), 500]])).v.partial).toBe(true);
    const code = async (t: Table, path = url, key = true, token: string | null = TOKEN) => {
      const { app } = appWith(t, {}, key);
      const r = await getJson(app, path, token);
      return [r.status, r.status === 401 ? '' : ApiError.parse(r.body).error.code];
    };
    expect(await code(withOver([[re('/info'), 500]]))).toEqual([502, 'upstream_unavailable']);
    expect(await code([[re('.'), 404]])).toEqual([404, 'token_not_found']);
    expect(await code(healthy(), url, false)).toEqual([503, 'upstream_not_configured']);
    expect(await code(healthy(), '/v1/xray/token/nope/deep')).toEqual([400, 'invalid_mint']);
    expect(await code(healthy(), `${url}?wallet=zzz`)).toEqual([400, 'invalid_query']);
    expect((await code(healthy(), url, true, null))[0]).toBe(401);
  });
});

describe('RWA allow-list: R01, R02, R17 are not applied (fast and deep)', () => {
  const row = { mint: MINT, rwaId: 'nvidia', issuerId: 'xstocks', symbol: 'NVDAx', updatedAt: '2026-12-12T03:00:00.000Z' };
  const risky = [[re('/info'), infoDoc({ mint_authority: 'yes', freeze_authority: 'yes' })]] as Table;
  const fast = async (table: Table, rwa?: RwaStore) => (await getJson(appWith(table, { rwa }).app, `/v1/xray/token/${MINT}`)).body.verdict;

  it('deep: allow-listed mint gets the info fact, status RWA, CLEAN; the same mint off the list is DANGER', async () => {
    const hit = await run(risky, { rwa: memRwa([row]) });
    expect(rules(hit)).toEqual(['RWA']);
    expect(fact(hit, 'RWA')).toMatchObject({ severity: 'info', title: { key: 'fact.rwa_issuer_rights' }, sources: [{ endpoint: 'rwas/{id}', fetchedAt: row.updatedAt }] });
    expect([hit.v.status, hit.v.level, hit.v.score]).toEqual(['RWA', 'CLEAN', 100]);
    const miss = await run(risky, { rwa: memRwa([]), mintAccount: async () => ({ owner: SPL, dataB64: authMint(true, true) }) });
    expect(rules(miss)).toEqual(expect.arrayContaining(['R01', 'R02']));
    expect(miss.v.level).toBe('DANGER');
  });

  it('fast: the same leftover applies, the rest of the fast route is unchanged', async () => {
    const hit = await fast(risky, memRwa([row]));
    expect(hit.facts.map((f: { rule: string }) => f.rule)).toEqual(['RWA']);
    expect([hit.status, hit.level]).toEqual(['RWA', 'CLEAN']);
    expect((await fast(risky, memRwa([]))).facts.map((f: { rule: string }) => f.rule)).toEqual(['R02', 'R01']);
    expect((await fast(risky)).facts.map((f: { rule: string }) => f.rule)).toEqual(['R02', 'R01']);
  });

  it('R17 is exempt for allow-listed mints', async () => {
    const r = await run([], { rwa: memRwa([row]), mintAccount: async () => ({ owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', dataB64: token22('transfer_hook') }) });
    expect(rules(r)).toEqual(['RWA']);
  });

  it('an unreadable allow-list does not exempt anything: rules apply and the verdict is partial', async () => {
    const broken = { byMint: async () => { throw new Error('db down'); }, byAsset: async () => [] };
    const v = await fast(risky, broken);
    expect(v.partial).toBe(true);
    expect(v.facts.map((f: { rule: string }) => f.rule)).toEqual(['R02', 'R01']);
    expect((await run(risky, { rwa: broken })).v.partial).toBe(true);
  });
});

describe('headline', () => {
  it('creator liquidity removal with top traders exiting is headline.insiders_exiting with usd, ago, k, n', async () => {
    const r = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 240 }])], [re('top_traders'), tradersDoc([[100, 90], [100, 90], [100, 90], [100, 10], [100, 10]])]]);
    expect(r.v.headline).toEqual({ key: 'headline.insiders_exiting', params: { usd: 100_000, ago: 240, k: 3, n: 5 } });
  });
  it('a removal by a non-creator uses the generic headline.lp_removed', async () => {
    const r = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 240, from: addr(2) }])]]);
    expect(r.v.headline.key).toBe('headline.lp_removed');
  });
});

describe('a missing field is never "safe": the rule is skipped and the verdict is partial', () => {
  const pool = (over: Record<string, unknown>) => [[re('/pools/[^/?]+\\?'), poolDoc(over)]] as Table;
  const partial = async (over: Table, x: Parameters<typeof appWith>[1] = {}) => (await run(over, x)).v.partial;
  it('no top pool in the market document', async () => {
    const noPool = { data: { attributes: { name: 'Giga', symbol: 'GIGA', price_usd: '0.5', fdv_usd: '1000000', total_supply: '1000000000000000', decimals: 6 } } };
    expect(await partial([[new RegExp(`/tokens/${MINT}\\?`), noPool]])).toBe(true);
  });
  it('pool reserve, creation time and DAMM lock figure null', async () => {
    const market = (p: Record<string, unknown>) => [[new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, p)]] as Table;
    expect(await partial([...pool({ reserve_in_usd: null }), ...market({ reserve_in_usd: null })])).toBe(true); // R10
    expect(await partial([...pool({ pool_created_at: null }), ...market({ pool_created_at: null })])).toBe(true); // R09
    expect(await partial([...pool({ pool_created_at: 'not a date' }), ...market({ pool_created_at: 'not a date' })])).toBe(true);
    expect(await partial(pool({ locked_liquidity_percentage: null }))).toBe(true); // R08 on DAMM v2
    expect(await partial([...pool({ locked_liquidity_percentage: null }), [new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, {}, 'pumpswap')]])).toBe(false); // not DAMM v2: no R08
  });
  it('liquidity removal without an amount or a time; creator sale without an amount', async () => {
    const ev = (o: Record<string, unknown>) => ({ data: [{ attributes: { kind: 'remove', tx_from_address: DEV, ...o } }] });
    for (const o of [{ volume_in_usd: null, block_timestamp: ago(60) }, { volume_in_usd: 'abc', block_timestamp: ago(60) }, { volume_in_usd: '5', block_timestamp: null }]) {
      expect(await partial([[re('liquidity_events'), ev(o)]])).toBe(true);
    }
    const sale = (o: Record<string, unknown>) => ({ data: [{ attributes: { kind: 'sell', tx_from_address: DEV, ...o } }] });
    expect(await partial([[re(`/tokens/${MINT}/trades`), sale({ volume_in_usd: null, block_timestamp: ago(60) })]])).toBe(true);
    expect(await partial([[re(`/tokens/${MINT}/trades`), sale({ volume_in_usd: '5', block_timestamp: null })]])).toBe(true);
  });
  it('h24 change null, a holder without a percentage, a trader without amounts, no creator address', async () => {
    expect(await partial([[re('token_price'), { data: { attributes: { token_prices: { [MINT]: '1' } } } }]])).toBe(true);
    expect(await partial([[re('top_holders'), { data: { attributes: { holders: [{ address: addr(1), percentage: null }] } } }]])).toBe(true);
    const nullTraders = { data: { attributes: { traders: [1, 2, 3].map((i) => ({ address: addr(i), total_buy_token_amount: null, total_sell_token_amount: '5' })) } } };
    expect(await partial([[re('top_traders'), nullTraders]])).toBe(true); // three unknown traders could be three sellers
    expect(await partial([[re('/info'), infoDoc({ developer_address: null })]])).toBe(true);
  });
  it('total supply: normalized_total_supply, else raw / 10^decimals, else R18 is skipped with partial', async () => {
    const range = tradesDoc([100, 100, 101].map((slot, i) => ({ kind: 'buy', secAgo: 800_000, from: addr(i + 1), out: 120_000_000, slot })));
    const withSupply = async (a: Record<string, unknown>) => run([[re('trades/range'), range], [new RegExp(`/tokens/${MINT}\\?`), { ...marketDoc(), data: { attributes: { fdv_usd: '1000000', ...a } } }]]);
    expect(rules(await withSupply({ normalized_total_supply: '1000000000' }))).toContain('R18');
    expect(rules(await withSupply({ total_supply: '1000000000000000', decimals: 6 }))).toContain('R18');
    const raw = await withSupply({ total_supply: '1000000000000000' });
    expect([rules(raw).includes('R18'), raw.v.partial]).toEqual([false, true]);
  });
});

describe('hostile upstream shapes never give a 500', () => {
  const market = new RegExp(`/tokens/${MINT}\\?`);
  const both = async (over: Table) => [(await run(over)), await getJson(appWith(withOver(over)).app, `/v1/xray/token/${MINT}`)] as const;
  it('a JSON null info body is 502; a null market body is partial (deep and fast)', async () => {
    for (const r of await both([[re('/info'), null]])) expect([r.status, r.body.error?.code]).toEqual([502, 'upstream_unavailable']);
    for (const r of await both([[market, null]])) expect([r.status, r.body.verdict.partial]).toEqual([200, true]);
  });
  it('included that is not an array, a null item, a missing.png logo, a bad pool address and creation time', async () => {
    const m = marketDoc();
    for (const doc of [{ ...m, included: 'x' }, { ...m, included: [null, 3] }, { ...m, included: [{ type: 'pool', attributes: poolAttrs({ address: 'not base58', pool_created_at: 'garbage' }), relationships: 'x' }] }]) {
      const [deepR, fastR] = await both([[market, doc]]);
      expect([deepR.status, deepR.body.verdict.partial, fastR.status]).toEqual([200, true, 200]); // the fast route does not read pool rules
    }
    for (const r of await both([[re('/info'), infoDoc({ image_url: 'missing.png' })]])) expect([r.status, r.body.token.logoUrl]).toEqual([200, null]);
    for (const r of await both([[market, marketDoc({}, { pool_created_at: 'garbage' })]])) expect([r.status, r.body.token.topPool.createdAt]).toEqual([200, null]);
  });
  it('non-base58 developer, holder, trader, LP and search base-token addresses', async () => {
    const bad = 'not-an-address';
    const cases: Table[] = [
      [[re('/info'), infoDoc({ developer_address: bad })]],
      [[re('top_holders'), { data: { attributes: { holders: [{ address: bad, percentage: '5' }] } } }]],
      [[re('top_traders'), { data: { attributes: { traders: [{ address: bad, total_buy_token_amount: '1', total_sell_token_amount: '1' }] } } }]],
      [[re('liquidity_events'), { data: [{ attributes: { kind: 'remove', tx_from_address: bad, volume_in_usd: '99999', block_timestamp: ago(30) } }] }]],
      [[re('search/pools'), searchDoc([{ a: MINT }, { a: bad }])]],
    ];
    for (const over of cases) { const r = await run(over); expect(r.status).toBe(200); routes.xrayTokenDeep.response.parse(r.body); }
  });
  it('a ticker search with hostile documents answers, never 500', async () => {
    const t: Table = [[re('search/pools'), { data: [null, { attributes: 1, relationships: null }], included: 'x' }]];
    const r = await getJson(appWith(t).app, '/v1/xray/ticker/GIGA');
    expect(r.status).toBeLessThan(500);
  });
});

describe('credits', () => {
  // candidates that MATCH the symbol, so tokens/multi and the 3 candidate infos run (a fixture where nothing matches skips them)
  const match = Array.from({ length: 20 }, (_, i) => ({ a: i ? addr(i % 10) : MINT, symbol: 'GIGA' }));
  it('a cold deep request: 21 CoinGecko calls (12 sources + 5 search pages + tokens/multi + 3 candidate infos), no wallet, no news', async () => {
    const r = await run([[re('search/pools'), searchDoc(match)]]);
    expect(r.urls.filter((u) => u.includes('search/pools'))).toHaveLength(5);
    expect(r.urls.filter((u) => u.includes('tokens/multi'))).toHaveLength(1);
    expect(r.urls.filter((u) => /\/tokens\/[^/?]+\/info/.test(u))).toHaveLength(1 + 3); // the token itself + 3 candidates
    expect(r.urls).toHaveLength(21);
  });
  it('a listed coin (news, insights) and ?wallet= (balances, pnl) add 4: 25 calls; up to 27 with three trades/range pages', async () => {
    const { app, urls } = appWith(withOver([[re('/info'), infoDoc({ coingecko_coin_id: 'giga' })], [re('search/pools'), searchDoc(match)], [re('/news|/insights'), 404], [re(`wallets/${WALLET}/`), 404]]), { mintAccount: splMint }); // 404: one call each, no retries
    const r = await getJson(app, `${url}?wallet=${WALLET}`, TOKEN, { authorization: await bearer(WALLET) });
    expect(r.status).toBe(200);
    expect(urls).toHaveLength(25);
  });
  it('a short search page: one page, no multi/info for an empty candidate set', async () => {
    expect((await run()).urls.length).toBeLessThanOrEqual(13);
  });
});

describe('a null input never reads as "no problem" (rule skipped, verdict partial)', () => {
  const partial = async (over: Table) => { const r = await run(over); expect(r.status).toBe(200); return r.v.partial; };
  it('R05 null creator share, R15 null gt_score, honeypot status unknown', async () => {
    expect(await partial([[re('/info'), infoDoc({ developer_holding_percentage: null })]])).toBe(true);
    expect(await partial([[re('/info'), infoDoc({ gt_score: null })]])).toBe(true);
    expect(await partial([[re('/info'), infoDoc({ is_honeypot: null })]])).toBe(true);
    expect(await partial([[re('/info'), infoDoc({ is_honeypot: 'maybe' })]])).toBe(true);
  });
  it('R14 buyers or sellers missing', async () => {
    expect(await partial([[re('/pools/[^/?]+\\?'), poolDoc({ transactions: { m5: { buyers: 3 } }, buy_volume_usd: { m5: '100' }, sell_volume_usd: { m5: '600' } })]])).toBe(true);
    expect(await partial([[re('/pools/[^/?]+\\?'), poolDoc({ transactions: {}, buy_volume_usd: { m5: '100' }, sell_volume_usd: { m5: '600' } })]])).toBe(true);
  });
  it('R16 a creator pnl row without counts', async () => {
    const row = (i: number, o: Record<string, unknown> = {}) => ({ token_address: addr(i), total_buy_count: 0, total_sell_count: 3, ...o });
    const doc = (rows: unknown[]) => ({ data: { attributes: { token_stats: rows } } });
    expect(await partial([[re('/pnl'), doc([row(1), row(2), row(3, { total_buy_count: null })])]])).toBe(true); // the unknown row could be the third
    expect(await partial([[re('/pnl'), doc([row(1), row(2, { total_buy_count: 4 }), row(3, { total_buy_count: null })])]])).toBe(false); // 1 + 1 < 3: decided
    expect((await run([[re('/pnl'), doc([row(1), row(2), row(3), row(4, { total_buy_count: null })])]])).v.partial).toBe(false); // already fires
  });
  it('R18 a buy without block_number or amount, or without a pool creation time', async () => {
    const buy = (o: Record<string, unknown>) => ({ data: [{ attributes: { kind: 'buy', tx_from_address: addr(1), to_token_amount: '5', block_number: 1, ...o } }] });
    expect(await partial([[re('trades/range'), buy({ block_number: null })]])).toBe(true);
    expect(await partial([[re('trades/range'), buy({ to_token_amount: null })]])).toBe(true);
    expect(await partial([[re('trades/range'), buy({ kind: null })]])).toBe(true);
    expect(await partial([[re('trades/range'), buy({})], [re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: null })], [new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, { pool_created_at: null })]])).toBe(true);
    expect(await partial([[re('trades/range'), buy({})]])).toBe(false);
  });
  it('other inputs: events and trades without a kind, no holders, no 24 h holder history, own clone figures unknown', async () => {
    expect(await partial([[re('liquidity_events'), { data: [{ attributes: { volume_in_usd: '1', block_timestamp: ago(5), tx_from_address: DEV } }] }]])).toBe(true);
    expect(await partial([[re(`/tokens/${MINT}/trades`), { data: [{ attributes: { tx_from_address: DEV, volume_in_usd: '1', block_timestamp: ago(5) } }] }]])).toBe(true);
    expect(await partial([[re('top_holders'), holdersDoc([])]])).toBe(true);
    expect(await partial([[re('token_price'), priceDoc(40)], [re('holders_chart'), chartDoc([[0, 800], [3600, 900]])]])).toBe(true);
    for (const own of [{ holders: {} }]) {
      expect(await partial([[re('/info'), infoDoc(own)], [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, reserve: 9_000_000, ageSec: 86_400 * 80 }])]])).toBe(true);
    }
  });
  it('clone search: a full five-page search is the whole SPEC 5.4.2 depth: complete, not partial (live: full pages for nearly every symbol)', async () => {
    const full = Array.from({ length: 20 }, (_, i) => ({ a: i ? addr(i % 10) : MINT, symbol: i ? 'FILL' : 'GIGA' }));
    expect(await partial([[re('search/pools'), searchDoc(full)]])).toBe(false);
    expect(await partial([[re('page=[3-5]'), 500], [re('search/pools'), searchDoc(full)]])).toBe(true); // a failed page: the list is incomplete
  });
  it('clone search: a full last page below the full depth means candidates may be cut (the guard stays for any depth below searchPages)', async () => {
    const full = Array.from({ length: 20 }, (_, i) => ({ a: i ? addr(i % 10) : MINT, symbol: i ? 'FILL' : 'GIGA' }));
    const set = await loadCandidates(cg3(searchDoc(full)), 'GIGA', NOW, 2);
    expect(set.complete).toBe(false);
    expect((await loadCandidates(cg3(searchDoc(full)), 'GIGA', NOW, 5)).complete).toBe(true);
    expect(await partial([[re('search/pools'), searchDoc(full.slice(0, 5))]])).toBe(false);
  });
});

describe('established assets and thin samples', () => {
  const est = (over: Record<string, unknown> = {}, market: Record<string, unknown> = { market_cap_usd: '50000000' }): Table => [
    [re('/info'), infoDoc({ coingecko_coin_id: 'giga', gt_verified: true, gt_score: 40, ...over })],
    [new RegExp(`/tokens/${MINT}\\?`), marketDoc(market)],
    [re('top_holders'), holdersDoc([60])],
    [re('top_traders'), tradersDoc([[100, 90], [100, 90], [100, 90], [100, 90], [100, 90]])],
    [re('/pnl'), pnlDoc([{ buys: 0, sells: 4 }, { buys: 0, sells: 4 }, { buys: 0, sells: 4 }])],
    [re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: ago(1800) })],
  ];
  const acct = { mintAccount: async () => ({ owner: SPL, dataB64: authMint(true, true) }) };
  const sevs = (r: Awaited<ReturnType<typeof run>>) => r.v.facts.filter((f) => f.rule !== 'R20').map((f) => [f.rule, f.severity]);

  it('R01, R02, R04, R09, R12, R15 and R16 are info without penalty: CLEAN 100', async () => {
    const r = await run(est(), acct);
    expect(sevs(r).sort()).toEqual([['R01', 'info'], ['R02', 'info'], ['R04', 'info'], ['R09', 'info'], ['R12', 'info'], ['R15', 'info'], ['R16', 'info']]);
    expect([r.v.level, r.v.score, r.v.headline.key]).toEqual(['CLEAN', 100, 'headline.healthy']);
  });

  it('R17 is info for an established token and critical for the same token below the market cap', async () => {
    const t22 = { mintAccount: async () => ({ owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', dataB64: token22('permanent_delegate') }) };
    const a = await run(est(), t22);
    expect([fact(a, 'R17')!.severity, a.v.level]).toEqual(['info', 'CLEAN']);
    const b = await run(est({}, { market_cap_usd: '49999999' }), t22);
    expect([fact(b, 'R17')!.severity, b.v.level]).toEqual(['critical', 'DANGER']);
  });

  it('below the market cap, with no coin id, not verified, or with a null cap the same rules score', async () => {
    for (const r of [await run(est({}, { market_cap_usd: '49999999' }), acct), await run(est({ coingecko_coin_id: null }), acct), await run(est({ gt_verified: false }), acct), await run(est({}, { market_cap_usd: null }), acct)]) {
      expect(fact(r, 'R02')!.severity).toBe('critical');
      expect(r.v.level).toBe('DANGER');
    }
  });

  it('an established token with a liquidity removal, a honeypot flag or no pool is still DANGER', async () => {
    const lp = await run([[re('liquidity_events'), liqDoc([{ kind: 'remove', usd: 100_000, secAgo: 240 }])], ...est()], acct);
    expect([fact(lp, 'R07')!.severity, lp.v.level]).toEqual(['critical', 'DANGER']);
    expect((await run(est({ is_honeypot: true }), acct)).v.level).toBe('DANGER');
    const none = await run([[new RegExp(`/tokens/${MINT}\\?`), { data: { attributes: { name: 'Giga', symbol: 'GIGA', market_cap_usd: '50000000' } }, included: [] }], ...est()], acct);
    expect([fact(none, 'R22')!.severity, none.v.level, none.v.headline.key]).toEqual(['critical', 'DANGER', 'headline.no_liquidity_pool']);
  });

  it('no top pool: R22 critical on the deep path, pool rules skipped (partial); with a pool there is none', async () => {
    const r = await run([[new RegExp(`/tokens/${MINT}\\?`), { data: { attributes: { name: 'Giga', symbol: 'GIGA' } }, included: [] }]]);
    expect([fact(r, 'R22')!.severity, r.v.level, r.v.headline.key, r.v.partial]).toEqual(['critical', 'DANGER', 'headline.no_liquidity_pool', true]);
    expect(rules(await run())).not.toContain('R22');
  });

  it('R14 needs 20 traders in 5 minutes: 1 seller and 0 buyers is no fact and not partial; 15 and 5 fires', async () => {
    const pool = (b: number, sl: number) => [[re('/pools/[^/?]+\\?'), poolDoc({ transactions: { m5: { buyers: b, sellers: sl } }, buy_volume_usd: { m5: '10' }, sell_volume_usd: { m5: '90' } })]] as Table;
    const few = await run(pool(0, 1));
    expect([rules(few).includes('R14'), few.v.partial]).toEqual([false, false]);
    expect(rules(await run(pool(5, 15)))).toContain('R14');
    expect(rules(await run(pool(5, 14)))).not.toContain('R14');
  });
});

describe('established assets: a rule that cannot change the level cannot make the verdict partial', () => {
  const est = (over: Record<string, unknown> = {}, market: Record<string, unknown> = { market_cap_usd: '50000000' }): Table => [
    [re('/info'), infoDoc({ coingecko_coin_id: 'giga', gt_verified: true, gt_score: 90, ...over })],
    [new RegExp(`/tokens/${MINT}\\?`), marketDoc(market)],
  ];
  const noCreator = { developer_address: null, developer_holding_percentage: null };
  // [name, table prepended to the token documents, what the verdict says for an established token]
  const cases: Array<[string, Record<string, unknown>, Table, boolean]> = [
    ['top_traders 404', {}, [[re('top_traders'), 404]], false],
    ['top_traders 500', {}, [[re('top_traders'), 500]], false],
    ['top_holders failed', {}, [[re('top_holders'), 500]], false],
    ['creator PnL failed', {}, [[re('/pnl'), 500]], false],
    ['no creator address and no creator share', noCreator, [], false],
    ['creator with a null creator share', { developer_holding_percentage: null }, [], true],
    ['creator trades failed', {}, [[re(`/tokens/${MINT}/trades`), 500]], true],
    ['liquidity events failed', {}, [[re('liquidity_events'), 500]], true],
    ['pool failed', {}, [[re('/pools/[^/?]+\\?'), 500]], true],
    ['clones failed', {}, [[re('search/pools'), 500]], true],
    ['price failed', {}, [[re('token_price'), 500]], true],
  ];
  const acct = { mintAccount: splMint };
  it.each(cases)('established: %s', async (_n, info, over, partial) => {
    expect((await run([...over, ...est(info)], acct)).v.partial).toBe(partial);
  });
  it.each(cases)('one dollar under the market cap threshold: %s is partial as before', async (_n, info, over) => {
    expect((await run([...over, ...est(info, { market_cap_usd: '49999999' })], acct)).v.partial).toBe(true);
  });
  it('no market document is partial for an established token', async () => {
    expect((await run([[new RegExp(`/tokens/${MINT}\\?`), 500], ...est()], acct)).v.partial).toBe(true);
  });
  it('a failed top_traders source stays in the request log and R12 gives no fact', async () => {
    const logs: string[] = [];
    const { app } = appWith(withOver([[re('top_traders'), 404], ...est()]), acct, true, undefined, undefined, 0, logs);
    const r = await getJson(app, url);
    expect(r.body.verdict.partial).toBe(false);
    expect(r.body.verdict.facts.map((f: { rule: string }) => f.rule)).not.toContain('R12');
    const line = logs.map((l) => JSON.parse(l) as Record<string, any>).find((l) => l.msg === 'xray sources')!; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(line.partial).toBe(false);
    expect(line.failed).toContainEqual({ source: 'top_traders', code: 'http' });
    expect(line.skipped).toContain('source_failed');
  });
});

describe('skip only when the outcome depends on the missing data', () => {
  const acct = (mint: boolean, freeze: boolean) => ({ mintAccount: async () => ({ owner: SPL, dataB64: authMint(mint, freeze) }) });
  it('R01/R02 on the deep path come from the mint account, whatever CoinGecko says', async () => {
    const both = await run([[re('/info'), infoDoc({ mint_authority: null, freeze_authority: null })]], acct(true, true));
    expect(rules(both)).toEqual(expect.arrayContaining(['R01', 'R02']));
    expect(fact(both, 'R02')!.sources[0]!.endpoint).toBe('rpc:getAccountInfo');
    expect(rules(await run([[re('/info'), infoDoc({ mint_authority: 'yes', freeze_authority: ADDR_ANY })]], acct(false, false)))).toEqual([]);
    const one = await run([], acct(false, true));
    expect([rules(one).includes('R01'), rules(one).includes('R02'), one.v.partial]).toEqual([false, true, false]);
    expect(rules(await run([], acct(true, false)))).toEqual(['R01']);
  });
  it('without the mint account the CoinGecko field decides: yes/address set, no/null revoked, anything else skips with partial', async () => {
    const down = { mintAccount: async () => null };
    const r = (v: unknown) => run([[re('/info'), infoDoc({ mint_authority: v, freeze_authority: 'no' })]], down);
    expect(rules(await r('yes'))).toContain('R01');
    expect(rules(await r(ADDR_ANY))).toContain('R01');
    for (const v of ['no', null]) expect(rules(await r(v))).not.toContain('R01');
    for (const v of ['unknown', '', undefined]) { const x = await r(v); expect([rules(x).includes('R01'), x.v.partial]).toEqual([false, true]); }
  });
  it('R13: a token younger than 24 h compares the latest holder count with its first point', async () => {
    const young = [[re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: ago(7200) })], [new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, { pool_created_at: ago(7200) })], [re('token_price'), priceDoc(500)]] as Table;
    const up = await run([...young, [re('holders_chart'), chartDoc([[0, 300], [6000, 5]])]]);
    expect([rules(up).includes('R13'), up.v.partial]).toEqual([false, false]); // holders rising: decided
    const down = await run([...young, [re('holders_chart'), chartDoc([[0, 5], [6000, 300]])]]);
    expect(rules(down)).toContain('R13');
    expect((await run([...young, [re('holders_chart'), chartDoc([[0, 5]])]])).v.partial).toBe(true); // one point: undecidable
    expect(await partialOf([[re('token_price'), priceDoc(500)], [re('holders_chart'), chartDoc([[0, 300], [6000, 5]])]])).toBe(true); // old pool, no history 24 h back
  });
  it('R11: an unknown own figure is judged at its maximum; a clone verdict that survives is kept', async () => {
    const orig = { a: OTHER, coin: 'giga', reserve: 9_000_000, ageSec: 86_400 * 80 };
    const unknownSelf = infoDoc({ holders: {}, gt_verified: null });
    const clone = await run([[re('/info'), unknownSelf], [re('search/pools'), searchDoc([{ a: MINT }, orig])]]);
    expect(rules(clone)).toContain('R11');
    expect([clone.v.status, clone.v.level]).toEqual(['CLONE', 'DANGER']);
    const close = await run([[re('/info'), unknownSelf], [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, reserve: 100 }])]]);
    expect([rules(close).includes('R11'), close.v.partial, close.v.status]).toEqual([false, false, 'ORIGINAL']); // not a clone even at the worst case: decided
  });
  it('R11: decided when the worst and the best case agree (original with unknown holders; fresh $200k token vs a $300 rival)', async () => {
    const unknownHolders = infoDoc({ holders: {}, coingecko_coin_id: 'giga', gt_verified: true });
    const orig = await run([[re('/info'), unknownHolders], [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, reserve: 500 }])]]);
    expect([orig.v.status, orig.v.partial, rules(orig).includes('R11')]).toEqual(['ORIGINAL', false, false]);
    for (const own of [{ holders: {} }, { gt_verified: null }]) {
      const r = await run([[re('/info'), infoDoc(own)], [re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: ago(600) })], [re('search/pools'), searchDoc([{ a: MINT }, { a: OTHER, reserve: 300, ageSec: 600 }])]]);
      expect([rules(r).includes('R11'), r.v.status === 'CLONE', r.v.partial]).toEqual([false, false, false]);
    }
  });
  it('R13: a young pool still uses the point 24 h before the last one when the chart reaches back', async () => {
    const young = [[re('/pools/[^/?]+\\?'), poolDoc({ pool_created_at: ago(7200) })], [new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, { pool_created_at: ago(7200) })], [re('token_price'), priceDoc(500)]] as Table;
    const r = await run([...young, [re('holders_chart'), chartDoc([[0, 300], [25 * 3600, 5], [40 * 3600, 1000]])]]);
    expect([rules(r).includes('R13'), r.v.partial]).toEqual([false, false]); // 5 -> 300 over 24 h: rising
  });
  it('R04: pools only means people hold 0% (decided); an empty list is partial', async () => {
    const pools = await run([[re('top_holders'), holdersDoc([40, 30], () => 'Raydium Pool')]]);
    expect([rules(pools).includes('R04'), pools.v.partial]).toEqual([false, false]);
    expect(await partialOf([[re('top_holders'), holdersDoc([])]])).toBe(true);
  });
  it('R14 with no sellers is decided; R12 and R16 are skipped only when unknown rows could change the result', async () => {
    expect(await partialOf([[re('/pools/[^/?]+\\?'), poolDoc({ transactions: { m5: { sellers: 0 } } })]])).toBe(false);
    expect(await partialOf([[re('/pools/[^/?]+\\?'), poolDoc({ transactions: { m5: { buyers: 4 } }, buy_volume_usd: { m5: '100' }, sell_volume_usd: { m5: '600' } })]])).toBe(true); // net -$500: could fire
    const net = (buy: string, sell: string) => poolDoc({ transactions: { m5: { buyers: 4 } }, buy_volume_usd: { m5: buy }, sell_volume_usd: { m5: sell } });
    expect(await partialOf([[re('/pools/[^/?]+\\?'), net('1000', '500')]])).toBe(false); // net +$500: cannot fire
  });
});
const partialOf = async (over: Table) => (await run(over)).v.partial;
const ADDR_ANY = addr(1);

describe('live CoinGecko shapes (spike S4)', () => {
  it('honeypot read from a string: "unknown" (live) is complete and silent, "yes" fires R03, "no" is silent, a boolean still works', async () => {
    const hp = (v: unknown) => run([[re('/info'), infoDoc({ is_honeypot: v })]]);
    const unknown = await hp('unknown');
    expect([rules(unknown).includes('R03'), unknown.v.partial]).toEqual([false, false]);
    expect(fact(await hp('yes'), 'R03')).toMatchObject({ severity: 'critical' });
    expect(rules(await hp(true))).toContain('R03');
    for (const v of ['no', false]) expect([rules(await hp(v)).includes('R03'), (await hp(v)).v.partial]).toEqual([false, false]);
  });

  it('pool volumes: buy_volume_usd / sell_volume_usd maps by window feed R14 from the m5 entry', async () => {
    const live = (m5: [string, string]) => poolDoc({ transactions: { m5: { buyers: 5, sellers: 15 } }, buy_volume_usd: { m5: m5[0], h1: '99999' }, sell_volume_usd: { m5: m5[1], h1: '0' } });
    expect(rules(await run([[re('/pools/[^/?]+\\?'), live(['10', '90'])]]))).toContain('R14');
    expect(rules(await run([[re('/pools/[^/?]+\\?'), live(['90', '10'])]]))).not.toContain('R14');
  });

  const page = (n: number, secAgo: number, next?: string) => ({ ...tradesDoc(Array.from({ length: n }, (_, i) => ({ kind: 'buy', secAgo: secAgo - i, from: addr(1 + (i % 3)), out: 120_000_000, slot: 100 + i }))), meta: next ? { next_cursor: next } : {} });
  it('trades/range follows next_cursor to the window start and merges the pages (R18 sees the earliest trades)', async () => {
    // newest page first (slots 500+, not the bundle), the oldest page holds the first-slot bundle
    const newest = { ...tradesDoc([{ kind: 'buy', secAgo: 800_000, from: addr(5), out: 120_000_000, slot: 900 }]), meta: { next_cursor: 'c2' } };
    const oldest = tradesDoc([{ kind: 'buy', secAgo: 800_000, from: addr(1), out: 120_000_000, slot: 100 }, { kind: 'buy', secAgo: 800_000, from: addr(2), out: 120_000_000, slot: 100 }, { kind: 'buy', secAgo: 800_000, from: addr(3), out: 120_000_000, slot: 101 }]);
    const r = await run([[re('trades/range.*cursor=c2'), oldest], [re('trades/range'), newest]]);
    expect(fact(r, 'R18')).toMatchObject({ title: { params: { wallets: 3 } } });
    expect(r.urls.filter((u) => u.includes('trades/range')).length).toBe(2);
  });

  it('trades/range: a window not exhausted within RANGE_MAX_PAGES (3) is a failed source (partial), never the newest trades read as the earliest', async () => {
    const r = await run([[re('trades/range'), page(3, 800_000, 'again')]]);
    expect(r.urls.filter((u) => u.includes('trades/range')).length).toBe(3);
    expect([rules(r).includes('R18'), r.v.partial]).toEqual([false, true]);
  });

  it('trades/range: a normal launch is one call, the request carries only the first RANGE_WINDOW_SEC seconds of the pool', async () => {
    const r = await run([[re('trades/range'), page(3, 800_000)]]);
    const calls = r.urls.filter((u) => u.includes('trades/range'));
    const created = Math.floor((NOW - 10 * 86_400_000) / 1000); // testkit pool age
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(`from=${created - RANGE_FROM_SLACK_SEC}&to=${created + RANGE_WINDOW_SEC}`);
    expect(r.v.partial).toBe(false);
  });

  it('trades/range: once the short window is closed a repeated X-Ray is served from cache (0 calls)', async () => {
    const mem = new Map<string, string>();
    const cache = { get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } } as unknown as CgCache;
    const { app, urls } = appWith(withOver([[re('trades/range'), page(3, 800_000)]]), { mintAccount: splMint }, true, cache);
    await getJson(app, url);
    await new Promise((r) => setTimeout(r, 20)); // the cache write is not awaited by the client
    const before = urls.filter((u) => u.includes('trades/range')).length;
    await getJson(app, url);
    expect([before, urls.filter((u) => u.includes('trades/range')).length]).toEqual([1, 1]);
  });

  it('trades/range: inside the lag margin after the window the answer is not cached, after it it is', async () => {
    const calls = async (ageSec: number) => {
      const mem = new Map<string, string>();
      const cache = { get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } } as unknown as CgCache;
      const over = withOver([[re('trades/range'), page(3, ageSec)], [new RegExp(`/tokens/${MINT}\\?`), marketDoc({}, { pool_created_at: ago(ageSec) })]]);
      const { app, urls } = appWith(over, { mintAccount: splMint }, true, cache);
      await getJson(app, url);
      await new Promise((r) => setTimeout(r, 20));
      await getJson(app, url);
      return urls.filter((u) => u.includes('trades/range')).length;
    };
    expect([await calls(RANGE_WINDOW_SEC + RANGE_LAG_MARGIN_SEC - 5), await calls(RANGE_WINDOW_SEC + RANGE_LAG_MARGIN_SEC + 5)]).toEqual([2, 1]);
  });

  it('trades/range hanging: the route still answers inside the deep budget as partial, and no second page is started', async () => {
    const t0 = Date.now();
    const r = await run([[re('trades/range'), 'hang']], { deepBudgetMs: 300 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.v.partial).toBe(true);
    expect(r.urls.filter((u) => u.includes('trades/range'))).toHaveLength(1);
  });

  it('top_traders: a row with token_balance null (live) is accepted, verdict complete', async () => {
    const r = await run([[re('top_traders'), tradersDoc([[100, 10], [100, 10], [100, 10], [100, 10], [100, 10]])]]); // testkit row 0 has token_balance null
    expect(r.v.partial).toBe(false);
  });

  it('requests respect live limits: top_holders asks for at most 40', async () => {
    const r = await run();
    const asked = r.urls.filter((u) => u.includes('top_holders')).map((u) => Number(new URL(u, 'http://x').searchParams.get('holders')));
    expect(asked).toEqual([40]);
  });
});

describe('a started promise always has a handler', () => {
  /** Runs `fn` with a process listener; returns what the process saw as unhandled after a few event-loop turns. */
  const unhandled = async (fn: () => Promise<void>) => {
    const seen: unknown[] = [];
    const on = (e: unknown) => { seen.push(e); };
    process.on('unhandledRejection', on);
    try { await fn(); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); } finally { process.off('unhandledRejection', on); }
    return seen;
  };
  const asWallet = async (key: boolean, table: Table, delayMs = 0) => {
    const { app } = appWith(table, { mintAccount: splMint }, key, undefined, undefined, delayMs);
    const r = await getJson(app, `${url}?wallet=${WALLET}`, TOKEN, { authorization: await bearer(WALLET) });
    return [r.status, r.body.error?.code];
  };
  it('upstream rejects before the session check resolves (no key): 503, nothing unhandled', async () => {
    let got: unknown;
    expect(await unhandled(async () => { got = await asWallet(false, healthy()); })).toEqual([]);
    expect(got).toEqual([503, 'upstream_not_configured']);
  });
  // behaviour test: the handlers are attached by then in any case, so this one cannot fail without the fix
  it('upstream rejects after the session check: 502, nothing unhandled', async () => {
    let got: unknown;
    expect(await unhandled(async () => { got = await asWallet(true, withOver([[re('/info'), 500]]), 60); })).toEqual([]);
    expect(got).toEqual([502, 'upstream_unavailable']);
  });
});
