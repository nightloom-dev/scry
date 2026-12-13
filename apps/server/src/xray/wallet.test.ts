import { readFileSync } from 'node:fs';
import { routes } from '@scry/shared';
import { describe, expect, it } from 'vitest';
import { NOW, MINT, OTHER, TX, WALLET, addr, ago, appWith, getJson, iso, type Table } from './testkit.js';
import { align } from './wallet.js';
import type { WTrade } from './wallet.parse.js';

const re = (s: string) => new RegExp(s);
const pnl = (extra: Record<string, unknown>[] = []) => ({ data: { attributes: { total_realized_pnl_usd: '184000', total_unrealized_pnl_usd: '-1200', token_stats: [
  { token_address: addr(1), symbol: 'WIN', realized_pnl_usd: '52000', total_buy_token_amount: '10', total_sell_token_amount: '9', total_sell_count: 3 },
  { token_address: addr(2), symbol: 'LOSE', realized_pnl_usd: '-300', total_buy_token_amount: '10', total_sell_token_amount: '9', total_sell_count: 2 },
  { token_address: addr(4), symbol: 'HODL', realized_pnl_usd: '0', total_buy_token_amount: '10', total_sell_token_amount: '0', total_sell_count: 0 }, ...extra] } } });
const balances = { data: [{ attributes: { token_address: addr(5), symbol: 'USDC', balance: '1000000', value_usd: null } }, { attributes: { token_address: addr(6), symbol: 'JUP', balance: '5', value_usd: '4.2' } }] };
const tr = (rows: Array<{ kind: 'buy' | 'sell'; secAgo: number; amount: number; hash?: string }>) => ({ data: rows.map((r) => ({ attributes: {
  tx_hash: r.hash ?? `h${r.secAgo}`, block_timestamp: ago(r.secAgo), to_token_address: r.kind === 'buy' ? MINT : addr(3), from_token_address: r.kind === 'sell' ? MINT : addr(3),
  to_token_amount: String(r.amount), from_token_amount: String(r.amount) } })) });
const transfers = (rows: Array<{ hash: string; secAgo: number; from?: string; amount?: number; dir?: 'in' | 'out'; mint?: string }>) => ({ data: rows.map((r) => ({ attributes: { tx_hash: r.hash, from_address: r.from ?? OTHER, amount: String(r.amount ?? 2_000_000), block_timestamp: ago(r.secAgo), ...(r.dir ? { direction: r.dir } : {}), ...(r.mint ? { token_address: r.mint } : {}) } })) });
const market = { data: { attributes: { normalized_total_supply: '1000000000' } } };
const base = (over: Table = []): Table => [...over,
  [re('/wallets/.+/pnl'), pnl()], [re('/wallets/.+/balances'), balances], [re('/transfers'), transfers([])], [re('/wallets/.+/trades'), tr([])], [new RegExp(`/tokens/${MINT}\\?`), market]];
const get = async (t: Table, qs = '', opts = {}) => { const { app, urls } = appWith(t, opts); return { ...(await getJson(app, `/v1/xray/wallet/${WALLET}${qs}`)), urls }; };
const H = 3600;

describe('GET /v1/xray/wallet/:address', () => {
  it('Shiller X-Ray: pnl, profitable share, winners and losers, unpriced assets; parses with the schema and matches the fixture shape', async () => {
    const fx = JSON.parse(readFileSync(new URL('../../../../packages/shared/fixtures/xrayWallet.json', import.meta.url), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    // a funding transfer and a viewer make every ADR-0024 field present (the database-backed ones are null here: wallet.extra.test.ts fills them)
    const r = await get(base([[re('/transfers'), transfers([{ hash: 'fund', secAgo: 20 * 86_400, dir: 'in', mint: addr(3) }])]]), `?viewer=${OTHER}`);
    expect(r.status).toBe(200);
    const b = routes.xrayWallet.response.parse(r.body);
    const ADR_0024_KEYS = ['verdict', 'pnl30d', 'fundedBy', 'rugDeployerTransfers', 'pastCalls', 'viewer', 'recentTrades']; // shrinks to nothing when the fixture gets these fields (ADR-0024)
    expect(Object.keys(b)).toEqual(expect.arrayContaining(Object.keys(fx)));
    expect(ADR_0024_KEYS).toEqual(expect.arrayContaining(Object.keys(b).filter((k) => !(k in fx)))); // any other extra key fails; fundedBy needs the database, so it may be absent here
    expect(b).toMatchObject({ address: WALLET, realizedPnlUsd: 184000, unrealizedPnlUsd: -1200, computedBy: 'SCRY', token: null, alignment: null });
    expect(b.profitableShare).toBe(0.5); // WIN and LOSE had sells, HODL had none
    expect(b.topWinners).toEqual([{ mint: addr(1), symbol: 'WIN', realizedPnlUsd: 52000 }]);
    expect(b.topLosers).toEqual([{ mint: addr(2), symbol: 'LOSE', realizedPnlUsd: -300 }]);
    expect(b.unpriced).toEqual([{ mint: addr(5), symbol: 'USDC', amount: 1_000_000 }]); // not counted in value: priced JUP is absent
    expect(b.facts.map((f) => f.rule)).toEqual(['SX_UNPRICED']);
    expect(b.sources.map((s) => s.endpoint)).toEqual(['onchain/wallets/{w}/pnl', 'onchain/wallets/{w}/balances', 'onchain/networks/solana/wallets/{w}/trades', 'onchain/networks/solana/wallets/{w}/transfers']);
    for (const s of b.sources) expect(s.fetchedAt).toBe(iso(NOW));
    expect(b.dataAsOf).toBe(iso(NOW));
  });

  it('free tokens: incoming transfers whose tx is not a trade, and sells above 1.05x buys', async () => {
    const t = base([[re('/transfers'), transfers([{ hash: TX, secAgo: 5 * H }, { hash: 'bought', secAgo: 9 * H }])], [re('/trades'), tr([{ kind: 'buy', secAgo: 9 * H, amount: 10, hash: 'bought' }])],
      [re('/pnl'), pnl([{ token_address: MINT, symbol: 'GIGA', realized_pnl_usd: '10', total_buy_token_amount: '10', total_sell_token_amount: '20', total_sell_count: 2 }])]]);
    const b = routes.xrayWallet.response.parse((await get(t, `?token=${MINT}`)).body);
    expect(b.token).toMatchObject({ mint: MINT, freeReceived: true, windowDays: 30, freeTransfers: [{ from: OTHER, amount: 2_000_000, txHash: TX }] });
    expect(b.token!.freeTransfers).toHaveLength(1);
    expect(b.facts.map((f) => [f.rule, f.title.key])).toEqual(expect.arrayContaining([['SX_FREE', 'fact.sold_more_than_bought'], ['SX_FREE_IN', 'fact.free_transfers']]));
    for (const f of b.facts) expect(f.sources.length).toBeGreaterThan(0);
    const clean = routes.xrayWallet.response.parse((await get(base([[re('/trades'), tr([{ kind: 'buy', secAgo: 9 * H, amount: 10 }])]]), `?token=${MINT}`)).body);
    expect(clean.token).toMatchObject({ freeReceived: false, freeTransfers: [] });
  });
});

describe('Post-Time Alignment: postTs moves the window', () => {
  // one buy 30 h ago (1% of supply), one sell 1 h ago, one sell 5 min ago: the same trades in every case below
  const trades = tr([{ kind: 'buy', secAgo: 30 * H, amount: 10_000_000 }, { kind: 'sell', secAgo: H, amount: 4_000_000 }, { kind: 'sell', secAgo: 300, amount: 1_000_000 }]);
  const t = base([[re('/wallets/.+/trades'), trades]]);
  const body = async (qs: string) => routes.xrayWallet.response.parse((await get(t, qs)).body);

  it('without postTs there is no alignment', async () => {
    expect((await body(`?token=${MINT}`)).alignment).toBeNull();
    expect((await body(`?postTs=${ago(10 * H)}`)).alignment).toBeNull(); // postTs without a token
  });

  it('with postTs 10 h ago the window [postTs - 24 h, now] reaches the buy 30 h ago: bought before the post, selling now', async () => {
    const a = (await body(`?token=${MINT}&postTs=${ago(10 * H)}`)).alignment!;
    expect(a).toMatchObject({ firstBuyOffsetSec: -20 * H, supplySharePct: 1, sellsAfterPost: 2, sellsAfterPostPct: 50, sellingNow: true, headline: { key: 'alignment.bought_before_post', params: { pct: 1, min: 1200 } } });
  });

  it('with postTs 2 h ago the same trades fall outside the window: no buy, a different result', async () => {
    const a = (await body(`?token=${MINT}&postTs=${ago(2 * H)}`)).alignment!;
    expect(a).toMatchObject({ firstBuyOffsetSec: null, supplySharePct: 0, headline: { key: 'alignment.no_buy' }, sellsAfterPost: 2 });
  });

  it('one token-filtered 30-day trades call serves both checks; postTs older than 30 days or in the future is a 400', async () => {
    const r = await get(t, `?token=${MINT}&postTs=${ago(10 * H)}`);
    expect(r.urls.filter((u) => u.includes('/wallets/') && u.includes('/trades') && u.includes('token='))).toHaveLength(1);
    const bad = async (secAgo: number) => (await get(t, `?token=${MINT}&postTs=${ago(secAgo)}`)).status;
    expect([await bad(31 * 86_400), await bad(-3600), await bad(-30)]).toEqual([400, 400, 200]);
  });

  it('buy after the post: offset > 0, headline.bought_after_post', async () => {
    const t2 = base([[re('/wallets/.+/trades'), tr([{ kind: 'buy', secAgo: 3 * H, amount: 20_000_000 }])]]);
    const b = routes.xrayWallet.response.parse((await get(t2, `?token=${MINT}&postTs=${ago(4 * H)}`)).body);
    expect(b.alignment).toMatchObject({ firstBuyOffsetSec: H, supplySharePct: 2, sellingNow: false, headline: { key: 'alignment.bought_after_post', params: { pct: 2, min: 60 } } });
  });

  it('align(): sells in the last 15 minutes mean selling now; amounts that do not fit the supply give null', () => {
    const buy: WTrade = { hash: 'a', at: NOW - H * 1000, kind: 'buy', amount: 5 };
    expect(align([buy, { hash: 'b', at: NOW - 600_000, kind: 'sell', amount: 1 }], NOW - 2 * H * 1000, NOW, 100)!.sellingNow).toBe(true);
    expect(align([buy, { hash: 'b', at: NOW - 1_000_000, kind: 'sell', amount: 1 }], NOW - 2 * H * 1000, NOW, 100)!.sellingNow).toBe(false);
    expect(align([buy], NOW - 2 * H * 1000, NOW, 4)).toBeNull();
    expect(align([buy], NOW - 2 * H * 1000, NOW, null)).toBeNull();
  });

  it('a buy without an amount is unknown: alignment null and one data_incomplete fact', async () => {
    const nullAmt = { data: [{ attributes: { tx_hash: 'x', block_timestamp: ago(3 * H), to_token_address: MINT, from_token_address: addr(3), to_token_amount: null, from_token_amount: '1' } }] };
    const b = routes.xrayWallet.response.parse((await get(base([[re('/wallets/.+/trades'), nullAmt]]), `?token=${MINT}&postTs=${ago(4 * H)}`)).body);
    expect(b.alignment).toBeNull();
    expect(b.facts.filter((f) => f.rule === 'SX_PARTIAL').map((f) => f.title.params.section)).toEqual(['alignment']);
    expect(align([{ hash: 'a', at: NOW - H * 1000, kind: 'buy', amount: 0 }], NOW - 2 * H * 1000, NOW, 100)).toBeNull();
  });

  it('total supply: normalized_total_supply, else total_supply / 10^decimals, else unknown', async () => {
    const buys = tr([{ kind: 'buy', secAgo: 3 * H, amount: 20_000_000 }]);
    const share = async (attrs: Record<string, unknown>) => {
      const b = routes.xrayWallet.response.parse((await get(base([[re('/wallets/.+/trades'), buys], [new RegExp(`/tokens/${MINT}\\?`), { data: { attributes: attrs } }]]), `?token=${MINT}&postTs=${ago(4 * H)}`)).body);
      return b.alignment?.supplySharePct ?? null;
    };
    expect(await share({ normalized_total_supply: '1000000000', total_supply: '1000000000000000' })).toBe(2);
    expect(await share({ total_supply: '1000000000000000', decimals: 6 })).toBe(2);
    expect(await share({ total_supply: '1000000000000000' })).toBeNull(); // raw atoms without decimals: not comparable
  });

  it('a null total_buy_token_amount is unknown, not zero: no "sold more than bought", a data_incomplete fact; oversold needs only the pnl', async () => {
    const stat = (buy: string | null) => pnl([{ token_address: MINT, symbol: 'G', realized_pnl_usd: '1', total_buy_token_amount: buy, total_sell_token_amount: '20', total_sell_count: 2 }]);
    const unknown = routes.xrayWallet.response.parse((await get(base([[re('/pnl'), stat(null)]]), `?token=${MINT}`)).body);
    expect(unknown.facts.map((f) => f.rule)).not.toContain('SX_FREE');
    expect(unknown.token?.freeReceived).toBe(false);
    expect(unknown.facts.filter((f) => f.rule === 'SX_PARTIAL')).toHaveLength(1);
    const noTrades = routes.xrayWallet.response.parse((await get(base([[re('/pnl'), stat('10')], [re('/trades'), 500], [re('/transfers'), 500]]), `?token=${MINT}`)).body);
    expect(noTrades.facts.map((f) => f.rule)).toContain('SX_FREE');
    expect(noTrades.token).toMatchObject({ freeReceived: true, freeTransfers: [] });
    expect(noTrades.facts.filter((f) => f.rule === 'SX_PARTIAL')).toHaveLength(1); // trades and transfers both failed: one fact for the section
  });

  it('a total supply that is missing marks the section incomplete instead of guessing', async () => {
    const t3 = base([[new RegExp(`/tokens/${MINT}\\?`), { data: { attributes: {} } }], [re('/wallets/.+/trades'), trades]]);
    const b = routes.xrayWallet.response.parse((await get(t3, `?token=${MINT}&postTs=${ago(10 * H)}`)).body);
    expect(b.alignment).toBeNull();
    expect(b.facts.find((f) => f.rule === 'SX_PARTIAL')).toMatchObject({ title: { key: 'fact.data_incomplete', params: { section: 'alignment' } } });
  });
});

describe('wallet route: failures and input', () => {
  it('pnl failing is 502; balances or trades failing keep the answer and add a data_incomplete fact', async () => {
    expect((await get(base([[re('/pnl'), 500]]))).status).toBe(502);
    const b = routes.xrayWallet.response.parse((await get(base([[re('/balances'), 500], [re('/transfers'), 500]]), `?token=${MINT}`)).body);
    expect(b.token).toBeNull();
    expect(b.facts.filter((f) => f.rule === 'SX_PARTIAL').map((f) => f.title.params.section)).toEqual(['balances', 'token']);
  });
  it('invalid address, token, postTs, future postTs: 400; no key 503; no token 401; a slow pnl is 502', async () => {
    const bad = async (path: string) => (await getJson(appWith(base()).app, path)).status;
    expect(await bad('/v1/xray/wallet/nope')).toBe(400);
    expect(await bad(`/v1/xray/wallet/${WALLET}?token=zzz`)).toBe(400);
    expect(await bad(`/v1/xray/wallet/${WALLET}?token=${MINT}&postTs=yesterday`)).toBe(400);
    expect(await bad(`/v1/xray/wallet/${WALLET}?token=${MINT}&postTs=${iso(NOW + 3_600_000)}`)).toBe(400);
    expect((await getJson(appWith(base(), {}, false).app, `/v1/xray/wallet/${WALLET}`)).status).toBe(503);
    expect((await getJson(appWith(base()).app, `/v1/xray/wallet/${WALLET}`, null)).status).toBe(401);
    expect((await get(base([[re('/pnl'), 'hang']]), '', { budgetMs: 100 })).status).toBe(502);
  });
});
