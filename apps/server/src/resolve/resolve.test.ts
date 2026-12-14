import { generateKeyPairSync } from 'node:crypto';
import { ApiError, isBase58Pubkey, ocrVariants, routes } from '@scry/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import { tokenInfo } from '../cg/fixtures.js';
import { writeLpFlag, type LpFlag } from '../xray/lpflag.js';
import { createClusterRpc } from '../rpc/client.js';
import { RPC_BATCH, MAX_CHOICES } from './resolve.js';
import fixture from '../../../../packages/shared/fixtures/resolve.json';
import quickFixture from '../../../../packages/shared/fixtures/resolveQuick.json';

const TOKEN = 'known-install-token';
const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: generateKeyPairSync('ed25519').privateKey } as unknown as AuthDeps;
const nocache: CgCache = { get: async () => null, set: async () => {} };
const GIGA = '3ssjFWv3QX4ni9GE4rkUV41yZk1AFeryJjQ36BdZRB5F';
const OTHER = 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL';
const WALLET = 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH';
const POOL = 'HWHvQhFmJB3NUcu1aihKmrKegfVxBEHzwVX6yZCKEsi1';
const SYSTEM = '11111111111111111111111111111111';
const TOKENP = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const AMM = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG';

type A = { owner: string; len: number; b165?: number } | null;
const mint = { owner: TOKENP, len: 82 };
type Fake = { chain: Record<string, A>; fail?: boolean; hang?: boolean; tx?: Record<string, string[]> };
/** Fake RPC: applies dataSlice like a node, records every key list it was asked for. */
function fakeRpc({ chain, fail, hang, tx }: Fake) {
  const calls: string[][] = [];
  const txCalls: string[] = [];
  const rpc = () => ({
    getMultipleAccounts: (keys: string[], cfg: { dataSlice: { offset: number; length: number } }) => ({
      send: async () => {
        calls.push(keys);
        if (hang) return new Promise(() => {});
        if (fail) throw new Error('rpc down');
        return { value: keys.map((k) => {
          const a = chain[k];
          if (!a) return null;
          const buf = Buffer.alloc(a.len);
          if (a.b165 !== undefined) buf[165] = a.b165;
          return { owner: a.owner, data: [buf.subarray(cfg.dataSlice.offset, cfg.dataSlice.offset + cfg.dataSlice.length).toString('base64'), 'base64'] };
        }) };
      },
    }),
    getTransaction: (sig: string) => ({
      send: async () => {
        txCalls.push(sig);
        if (tx?.[sig]?.[0] === 'raw') return { meta: { postTokenBalances: [{ mint: 'not-a-mint' }, {}, { mint: 7 }] } };
        if (hang) return new Promise(() => {});
        const m = tx?.[sig];
        if (!m) throw new Error('no tx');
        return { meta: { preTokenBalances: m.map((x) => ({ mint: x })), postTokenBalances: m.map((x) => ({ mint: x })) } };
      },
    }),
  });
  return { rpc: rpc as never, calls, txCalls };
}
const res = (status: number, body: unknown = {}) => ({ status, headers: { get: () => null }, json: async () => body });
const multi = { data: [{ attributes: { address: GIGA, symbol: 'GIGA', name: 'GIGA', image_url: 'missing.png', total_reserve_in_usd: '43000' } }] };
const market = { data: { attributes: { symbol: 'GIGA', name: 'GIGA', price_usd: '1' } }, included: [{ type: 'pool', attributes: { address: 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH' }, relationships: { dex: { data: { id: 'other-dex' } } } }] };
const defaultCg = (url: string) => (url.includes('/tokens/multi/') ? res(200, multi) : url.includes('/info') ? res(200, { data: { attributes: { ...tokenInfo.data.attributes, freeze_authority: 'yes' } } }) : res(200, market));
function mk(chain: Record<string, A>, o: { cg?: (u: string) => ReturnType<typeof res>; rpcFail?: boolean; noCg?: boolean; hang?: boolean; tx?: Record<string, string[]>; db?: unknown; rwa?: unknown; cache?: CgCache; hangCg?: boolean; rpcMs?: number } = {}) {
  const { rpc, calls, txCalls } = fakeRpc({ chain, fail: o.rpcFail, hang: o.hang, tx: o.tx });
  const urls: string[] = [];
  const fetch: CgFetch = async (url) => { urls.push(url); if (o.hangCg) return new Promise<never>(() => {}); return (o.cg ?? defaultCg)(url); };
  const cg = o.noCg ? undefined : new CgClient({ apiKey: 'k', cache: o.cache ?? nocache, governor: new CreditGovernor(1000), fetch, sleep: async () => {} });
  return { app: buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, resolve: { rpc, rpcTimeoutMs: o.rpcMs ?? 50, quickDeadlineMs: 150, db: o.db as never }, xray: { budgetMs: 300, rwa: o.rwa as never } }), calls, urls, txCalls };
}
const post = (app: ReturnType<typeof mk>['app'], path: string, payload: unknown, token: string | null = TOKEN) =>
  app.inject({ method: 'POST', url: path, payload: payload as object, headers: token ? { 'x-install-token': token } : {} });
const resolve = async (m: ReturnType<typeof mk>, entities: unknown[], extra = {}) => {
  const r = await post(m.app, '/v1/resolve', { entities, ...extra });
  expect(r.statusCode).toBe(200);
  return routes.resolve.response.parse(r.json()).results;
};

// two valid 44-char OCR readings of a noisy string, both made up
const noisy = GIGA.replace('3ss', '3s5').replace('jFW', 'jFl'); // contains an `l`: not base58
const variants = ocrVariants(noisy);

describe('POST /v1/resolve', () => {
  it('matches the fixture shape for a token address', async () => {
    const [r] = await resolve(mk({ [GIGA]: mint }), [{ kind: 'address', value: GIGA }]);
    expect(r).toEqual(fixture.results[0]); // logoUrl null: image_url was 'missing.png', not an absolute URL
  });

  it('accepts the only OCR variant that exists on chain', async () => {
    expect(variants.length).toBeGreaterThan(1);
    const m = mk({ [variants[1]!]: mint });
    const [r] = await resolve(m, [{ kind: 'address', value: variants[0], ocrVariants: variants.slice(1) }]);
    expect(r).toMatchObject({ type: 'token', confidence: 'high', candidates: [{ address: variants[1] }] });
    expect(m.calls).toHaveLength(1); // one getMultipleAccounts for the whole request
  });

  it('offers a choice when several OCR variants exist', async () => {
    const m = mk({ [variants[0]!]: mint, [variants[1]!]: mint });
    const [r] = await resolve(m, [{ kind: 'address', value: variants[0], ocrVariants: variants.slice(1) }]);
    expect(r).toMatchObject({ type: 'token', confidence: 'low', hint: { key: 'resolve.choose', params: { count: 2 } } });
    expect(r!.candidates.map((c) => c.address).sort()).toEqual([variants[0], variants[1]].sort());
  });

  it('no OCR variant on chain is not_found, not an error', async () => {
    const [r] = await resolve(mk({}, { cg: () => res(200, { data: [] }) }), [{ kind: 'address', value: variants[0], ocrVariants: variants.slice(1) }]);
    expect(r).toMatchObject({ type: 'unknown', confidence: 'low', hint: { key: 'resolve.not_found' } });
  });

  it('classifies wallet, pool and unknown program accounts; one RPC call for all', async () => {
    const m = mk({ [WALLET]: { owner: SYSTEM, len: 0 }, [POOL]: { owner: AMM, len: 300 }, [OTHER]: { owner: AMM.replace('cpam', 'cpan'), len: 10 } });
    const r = await resolve(m, [{ kind: 'address', value: WALLET }, { kind: 'address', value: POOL }, { kind: 'address', value: OTHER }]);
    expect(r.map((x) => x.type)).toEqual(['wallet', 'pool', 'unknown']);
    expect(r[2]!.hint?.key).toBe('resolve.unknown_account');
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]).toHaveLength(3);
  });

  it('a Token-2022 mint with extensions is a token, a Token-2022 account is not', async () => {
    const T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
    const m = mk({ [GIGA]: { owner: T22, len: 300, b165: 1 }, [OTHER]: { owner: T22, len: 300, b165: 2 } }, { noCg: true });
    expect((await resolve(m, [{ kind: 'address', value: GIGA }, { kind: 'address', value: OTHER }])).map((x) => x.type)).toEqual(['token', 'unknown']);
  });

  it('a missing account is a wallet only with a non-zero CoinGecko balance (live shape: data is an object with attributes.balances)', async () => {
    const row = (balance: string) => ({ network: 'solana', address: '11111111111111111111111111111111', token_type: 'native', symbol: 'SOL', decimals: 9, balance_raw: '1', balance, price_usd: '58.2', value_usd: null });
    const doc = (...rows: unknown[]) => ({ data: { id: 'w', type: 'wallet_balance', attributes: { wallet_address: 'w', total_holdings: rows.length, balances: rows } } });
    const m = mk({}, { cg: () => res(200, doc(row('0'), row('0.086623313'))) });
    expect((await resolve(m, [{ kind: 'address', value: WALLET }]))[0]).toMatchObject({ type: 'wallet', confidence: 'medium' });
    const zero = mk({}, { cg: () => res(200, doc(row('0'))) });
    expect((await resolve(zero, [{ kind: 'address', value: WALLET }]))[0]).toMatchObject({ type: 'unknown', hint: { key: 'resolve.not_found' } });
    const down = mk({}, { cg: () => res(500) });
    expect((await resolve(down, [{ kind: 'address', value: WALLET }]))[0]).toMatchObject({ type: 'unknown', hint: { key: 'resolve.market_data_unavailable' } });
  });

  it('links: dexscreener pool, solscan tx, unsupported host, link without an address', async () => {
    const m = mk({ [POOL]: { owner: AMM, len: 300 } }, { cg: () => res(404) });
    const r = await resolve(m, [
      { kind: 'link', url: `https://dexscreener.com/solana/${POOL}` },
      { kind: 'link', url: `https://solscan.io/tx/${'5'.repeat(88)}` },
      { kind: 'link', url: 'https://example.com/x' },
      { kind: 'link', url: 'https://birdeye.so/home' },
    ]);
    expect(r.map((x) => [x.type, x.hint?.key])).toEqual([['pool', undefined], ['tx', 'resolve.transaction'], ['unknown', 'resolve.unsupported_link'], ['unknown', 'resolve.unsupported_link']]);
  });

  it('tickers come from CoinGecko pool search, exact symbol only, by liquidity', async () => {
    const search = {
      data: [
        { attributes: { reserve_in_usd: '10' }, relationships: { base_token: { data: { id: `solana_${OTHER}` } } } },
        { attributes: { reserve_in_usd: '500' }, relationships: { base_token: { data: { id: `solana_${GIGA}` } } } },
        { attributes: { reserve_in_usd: '900' }, relationships: { base_token: { data: { id: `solana_${WALLET}` } } } },
      ],
      included: [
        { id: `solana_${OTHER}`, type: 'token', attributes: { address: OTHER, symbol: 'giga', name: 'Fake' } },
        { id: `solana_${GIGA}`, type: 'token', attributes: { address: GIGA, symbol: 'GIGA', name: 'GIGA' } },
        { id: `solana_${WALLET}`, type: 'token', attributes: { address: WALLET, symbol: 'GIGAX', name: 'No' } },
      ],
    };
    const [r] = await resolve(mk({}, { cg: () => res(200, search) }), [{ kind: 'ticker', symbol: 'GIGA' }]);
    expect(r).toMatchObject({ type: 'ticker', confidence: 'medium', hint: { key: 'resolve.choose', params: { count: 2 } } });
    expect(r!.candidates.map((c) => c.address)).toEqual([GIGA, OTHER]);
  });

  describe('RWA tickers (SPEC 5.4.2 p.1)', () => {
    const NVDAX = '3ssjFWv3QX4ni9GE4rkUV41yZk1AFeryJjQ36BdZRB5F';
    const list = { data: [{ id: 'nvidia', attributes: { symbol: 'NVDA' } }] };
    const asset = { data: { attributes: { tokens: [{ symbol: 'NVDAx', platforms: { solana: NVDAX } }] } } };
    const nvdaMulti = { data: [{ attributes: { address: NVDAX, symbol: 'NVDAx', name: 'NVIDIA xStock', total_reserve_in_usd: '90000' } }] };
    const empty = { data: [], included: [] };
    const cgFor = (o: { search?: unknown; list?: unknown; fail?: (u: string) => boolean } = {}) => (u: string) =>
      o.fail?.(u) ? res(500) : u.includes('/rwas/list') ? res(200, o.list ?? list) : u.includes('/rwas/nvidia') ? res(200, asset) : u.includes('/tokens/multi/') ? res(200, nvdaMulti) : res(200, o.search ?? empty);
    it('$NVDA is found through rwas/list: the asset document names the Solana mint, `describe` fills the rest', async () => {
      const m = mk({}, { cg: cgFor() });
      const [r] = await resolve(m, [{ kind: 'ticker', symbol: 'NVDA' }]);
      expect(r).toMatchObject({ type: 'ticker', confidence: 'high', candidates: [{ address: NVDAX, symbol: 'NVDAx', name: 'NVIDIA xStock', logoUrl: null, reserveUsd: 90000 }] });
      expect(m.urls).toHaveLength(4); // search, rwas/list, rwas/nvidia, tokens/multi
    });
    it('uses the allow-list rows when there are any (no asset call)', async () => {
      const rwa = { byMint: async () => null, byAsset: async () => [{ mint: NVDAX, rwaId: 'nvidia', issuerId: 'x', symbol: 'NVDAx', updatedAt: '2026-12-01T00:00:00.000Z' }] };
      const m = mk({}, { cg: cgFor(), rwa });
      const [r] = await resolve(m, [{ kind: 'ticker', symbol: 'nvda' }]);
      expect(r!.candidates.map((c) => c.address)).toEqual([NVDAX]);
      expect(m.urls.some((u) => u.includes('/rwas/nvidia'))).toBe(false);
    });
    it('a ticker that is both a normal token and an RWA lists the RWA first', async () => {
      const search = { data: [{ attributes: { reserve_in_usd: '500' }, relationships: { base_token: { data: { id: `solana_${OTHER}` } } } }], included: [{ id: `solana_${OTHER}`, type: 'token', attributes: { address: OTHER, symbol: 'NVDA', name: 'Fake' } }] };
      const [r] = await resolve(mk({}, { cg: cgFor({ search }) }), [{ kind: 'ticker', symbol: 'NVDA' }]);
      expect(r).toMatchObject({ type: 'ticker', confidence: 'medium', hint: { key: 'resolve.choose', params: { count: 2 } } });
      expect(r!.candidates.map((c) => c.address)).toEqual([NVDAX, OTHER]);
    });
    const copycats = (n: number, reserve: number) => ({
      data: Array.from({ length: n }, (_, i) => ({ attributes: { reserve_in_usd: String(reserve) }, relationships: { base_token: { data: { id: `solana_${CATS[i]}` } } } })),
      included: Array.from({ length: n }, (_, i) => ({ id: `solana_${CATS[i]}`, type: 'token', attributes: { address: CATS[i], symbol: 'NVDA', name: 'Fake' } })),
    });
    const CATS = Array.from({ length: 8 }, (_, i) => GIGA.slice(0, 3) + 'abcdefgh'[i]! + GIGA.slice(4));
    it('the RWA group stays in front when copycats are more liquid, even 8 of them', async () => {
      for (const n of [1, 8]) {
        const [r] = await resolve(mk({}, { cg: cgFor({ search: copycats(n, 5_000_000) }) }), [{ kind: 'ticker', symbol: 'NVDA' }]);
        expect(r!.candidates[0]!.address).toBe(NVDAX);
        expect(r!.candidates).toHaveLength(Math.min(n + 1, MAX_CHOICES));
      }
    });
    it('a copycat is capped at medium when the RWA has no Solana mint, or the RWA lookup did not complete', async () => {
      const noMint = (u: string) => (u.includes('/rwas/nvidia') ? res(200, { data: { attributes: { tokens: [] } } }) : cgFor({ search: copycats(1, 100) })(u));
      const [a] = await resolve(mk({}, { cg: noMint }), [{ kind: 'ticker', symbol: 'NVDA' }]);
      expect(a).toMatchObject({ type: 'ticker', confidence: 'medium', candidates: [{ address: CATS[0] }] });
      const [b] = await resolve(mk({}, { cg: cgFor({ search: copycats(1, 100), fail: (u) => u.includes('/rwas/') }) }), [{ kind: 'ticker', symbol: 'NVDA' }]);
      expect(b).toMatchObject({ type: 'ticker', confidence: 'medium' });
      const [c] = await resolve(mk({}, { cg: cgFor({ search: copycats(1, 100), list: { data: [] } }) }), [{ kind: 'ticker', symbol: 'NVDA' }]);
      expect(c).toMatchObject({ confidence: 'high' }); // list answered and does not have the symbol
    });
    it('an RWA lookup cut off by the call budget answers limit_reached, not ticker_not_found', async () => {
      const m = mk({}, { cg: cgFor() });
      const r = await resolve(m, [...['NVDA', 'TSLA'], ...Array.from({ length: 8 }, (_, i) => `T${i}`)].map((symbol) => ({ kind: 'ticker', symbol })));
      expect(r[0]).toMatchObject({ type: 'unknown', hint: { key: 'resolve.limit_reached' } }); // NVDA: the asset call lost its slot to the later tickers
      expect(r.at(-1)!.hint?.key).toBe('resolve.limit_reached');
    });
    it('the RWA branch adds at most one budget: a slow allow-list and asset call do not stack', async () => {
      const rwa = { byMint: async () => null, byAsset: () => new Promise<never>(() => {}) };
      const t0 = Date.now();
      const [r] = await resolve(mk({}, { cg: cgFor({ search: copycats(1, 100) }), rwa }), [{ kind: 'ticker', symbol: 'NVDA' }]);
      expect(r).toMatchObject({ type: 'ticker', confidence: 'medium' });
      expect(Date.now() - t0).toBeLessThan(450); // budget 300 ms, once
    });
    it('a ticker in neither is still ticker_not_found', async () => {
      const [r] = await resolve(mk({}, { cg: cgFor() }), [{ kind: 'ticker', symbol: 'ZZZ' }]);
      expect(r).toMatchObject({ type: 'ticker', candidates: [], hint: { key: 'resolve.ticker_not_found' } });
    });
    it('rwas/list failing or malformed: the normal path still answers, no 5xx', async () => {
      const search = { data: [{ attributes: { reserve_in_usd: '500' }, relationships: { base_token: { data: { id: `solana_${OTHER}` } } } }], included: [{ id: `solana_${OTHER}`, type: 'token', attributes: { address: OTHER, symbol: 'NVDA', name: 'Fake' } }] };
      for (const o of [{ search, fail: (u: string) => u.includes('/rwas/list') }, { search, list: 'not a list' }]) {
        const [r] = await resolve(mk({}, { cg: cgFor(o) }), [{ kind: 'ticker', symbol: 'NVDA' }]);
        expect(r).toMatchObject({ type: 'ticker', confidence: 'medium', candidates: [{ address: OTHER }] }); // the server cannot rule out an RWA
      }
    });
    it('rwas/list hanging: the answer comes within the budget', async () => {
      const t0 = Date.now();
      const [r] = await resolve(mk({}, { hangCg: true }), [{ kind: 'ticker', symbol: 'NVDA' }]);
      expect(r).toMatchObject({ type: 'ticker', hint: { key: 'resolve.market_data_unavailable' } });
      expect(Date.now() - t0).toBeLessThan(1500);
    });
    it('resolve/quick never calls rwas/list and answers without waiting for its deadline', async () => {
      const m = mk({}, { hangCg: true });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); // no timer fires: an answer that waited for the deadline would never come
      try {
        const r = await post(m.app, '/v1/resolve/quick', { entities: [{ kind: 'ticker', symbol: 'NVDA' }] });
        expect(r.statusCode).toBe(200);
        expect(m.urls).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('truncated address with ticker context is found through CoinGecko search', async () => {
    const search = {
      data: [{ attributes: { reserve_in_usd: '500' }, relationships: { base_token: { data: { id: `solana_${GIGA}` } } } }],
      included: [{ id: `solana_${GIGA}`, type: 'token', attributes: { address: GIGA, symbol: 'GIGA', name: 'GIGA' } }],
    };
    const m = mk({}, { cg: (u) => res(200, u.includes('search') ? search : multi) });
    const [r] = await resolve(m, [{ kind: 'truncated', prefix: GIGA.slice(0, 4), suffix: GIGA.slice(-4) }], { contextTickers: ['GIGA'] });
    expect(r).toMatchObject({ type: 'token', confidence: 'high', candidates: [{ address: GIGA, reserveUsd: 500 }] });
    const [none] = await resolve(m, [{ kind: 'truncated', prefix: 'zzzz', suffix: 'yyyy' }], { contextTickers: ['GIGA'] });
    expect(none).toMatchObject({ type: 'unknown', hint: { key: 'resolve.truncated_none' } });
  });

  it('RPC failure: unknown with a hint, still 200 and still schema-valid; tickers unaffected', async () => {
    const m = mk({}, { rpcFail: true, cg: () => res(200, { data: [], included: [] }) });
    const r = await resolve(m, [{ kind: 'address', value: GIGA }, { kind: 'ticker', symbol: 'ZZZ' }]);
    expect(r[0]).toMatchObject({ type: 'unknown', hint: { key: 'resolve.rpc_unavailable' } });
    expect(r[1]).toMatchObject({ type: 'ticker', hint: { key: 'resolve.ticker_not_found' } });
  });

  it('CoinGecko failure: the on-chain answer is returned with empty metadata', async () => {
    const m = mk({ [GIGA]: mint }, { cg: () => res(500) });
    const [r] = await resolve(m, [{ kind: 'address', value: GIGA }]);
    expect(r).toEqual({ index: 0, type: 'token', confidence: 'high', candidates: [{ address: GIGA, symbol: null, name: null, logoUrl: null, reserveUsd: null }] });
    const [t] = await resolve(mk({}, { cg: () => res(500) }), [{ kind: 'ticker', symbol: 'GIGA' }]);
    expect(t!.hint?.key).toBe('resolve.market_data_unavailable');
  });

  it('chunks RPC keys by the 100-key limit and fans out at most 64 variants per entity', async () => {
    const L = 'abcdefghijkmnopqrstuvwxyz';
    const many = Array.from({ length: 3 }, (_, e) => ({ kind: 'address', value: GIGA, ocrVariants: Array.from({ length: 50 }, (_, i) => GIGA.slice(0, 4) + L[e * 5 + (i % 5)]! + L[Math.floor(i / 5)]! + GIGA.slice(6)) }));
    const m = mk({}, { noCg: true });
    const keys = many.flatMap((e) => [e.value, ...e.ocrVariants]).filter((k) => isBase58Pubkey(k));
    await resolve(m, many);
    expect(m.calls.every((c) => c.length <= RPC_BATCH)).toBe(true);
    expect(m.calls.length).toBeGreaterThan(1);
    expect(m.calls.flat().length).toBe(new Set(keys).size);
    expect(MAX_CHOICES).toBeLessThanOrEqual(10);
    const over = await post(m.app, '/v1/resolve', { entities: [{ kind: 'address', value: GIGA, ocrVariants: Array(65).fill(OTHER) }] });
    expect(over.statusCode).toBe(400);
  });

  it('400 on bad bodies, 401 without install token, errors parse as ApiError', async () => {
    const m = mk({});
    for (const body of [{}, { entities: [] }, { entities: [{ kind: 'nope' }] }]) {
      const r = await post(m.app, '/v1/resolve', body);
      expect(r.statusCode).toBe(400);
      expect(ApiError.parse(r.json()).error.code).toBe('invalid_request');
    }
    expect((await post(m.app, '/v1/resolve', { entities: [{ kind: 'ticker', symbol: 'A' }] }, null)).statusCode).toBe(401);
  });
});

describe('POST /v1/resolve/quick', () => {
  it('matches the fixture shape: mint and colour for a token', async () => {
    const m = mk({ [GIGA]: mint });
    const r = await post(m.app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }, { kind: 'ticker', symbol: 'GIGA' }] });
    const body = routes.resolveQuick.response.parse(r.json());
    expect(body.results[0]).toEqual(quickFixture.results[0]);
    expect(body.results[1]).toEqual({ index: 1, mint: null, level: null });
    expect(m.urls.some((u) => u.includes('search'))).toBe(false); // the cheap path never searches
  });

  it('top_traders is asked ahead of time once per uncached mint, from the second pass only; a cached verdict asks for nothing', async () => {
    const top = (urls: string[]) => urls.filter((u) => u.includes('top_traders'));
    const cold = mk({ [GIGA]: mint, [OTHER]: mint });
    await post(cold.app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }, { kind: 'address', value: OTHER }] });
    await new Promise((r) => setTimeout(r, 20));
    expect(top(cold.urls)).toHaveLength(2); // one per mint, not one per pass
    const warmCache: CgCache = { get: async (k) => (k.includes('top_traders') ? null : JSON.stringify({ d: k.includes('/info') ? { data: { attributes: { ...tokenInfo.data.attributes, freeze_authority: 'yes' } } } : market, t: new Date().toISOString() })), set: async () => {} };
    const warm = mk({ [GIGA]: mint }, { cache: warmCache });
    const r = await post(warm.app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }] });
    expect(routes.resolveQuick.response.parse(r.json()).results[0]!.level).not.toBeNull(); // answered from the cache
    await new Promise((r2) => setTimeout(r2, 20));
    expect(warm.urls).toEqual([]); // no verdict call and no prefetch behind a cached chip
  });

  it('accepts 20 entities, rejects 21 with an ApiError', async () => {
    const m = mk({ [GIGA]: mint });
    const e = (n: number) => Array.from({ length: n }, () => ({ kind: 'address', value: GIGA }));
    expect((await post(m.app, '/v1/resolve/quick', { entities: e(20) })).statusCode).toBe(200);
    const r = await post(m.app, '/v1/resolve/quick', { entities: e(21) });
    expect(r.statusCode).toBe(400);
    expect(ApiError.parse(r.json()).error.code).toBe('invalid_request');
  });

  it('CoinGecko or RPC failure gives nulls, not an error', async () => {
    const a = await post(mk({ [GIGA]: mint }, { cg: () => res(500) }).app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }] });
    expect(routes.resolveQuick.response.parse(a.json()).results[0]).toEqual({ index: 0, mint: GIGA, level: null });
    const b = await post(mk({}, { rpcFail: true }).app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }] });
    expect(routes.resolveQuick.response.parse(b.json()).results[0]).toEqual({ index: 0, mint: null, level: null });
  });
});

describe('limits, failures and links', () => {
  it('bad percent-escape in a link, and a failing entity, never fail the batch', async () => {
    const m = mk({ [GIGA]: mint }, { tx: {} });
    const r = await resolve(m, [{ kind: 'link', url: 'https://solscan.io/%E0%A4%A' }, { kind: 'link', url: `https://solscan.io/tx/${'5'.repeat(88)}` }, { kind: 'address', value: GIGA }]);
    expect(r.map((x) => x.type)).toEqual(['unknown', 'tx', 'token']);
    expect(r[1]!.candidates).toEqual([]); // getTransaction failed: the plain answer stays
  });

  it('transaction links return the mints involved', async () => {
    const sig = '5'.repeat(88);
    const r = await resolve(mk({}, { tx: { [sig]: [GIGA, GIGA, OTHER] } }), [{ kind: 'link', url: `https://solscan.io/tx/${sig}` }]);
    expect(r[0]).toMatchObject({ type: 'tx', hint: { key: 'resolve.transaction' } });
    expect(r[0]!.candidates.map((c) => c.address)).toEqual([GIGA, OTHER]);
  });

  it('explorer links for devnet or testnet are not looked up on mainnet', async () => {
    const m = mk({ [POOL]: { owner: AMM, len: 300 } });
    const r = await resolve(m, [{ kind: 'link', url: `https://explorer.solana.com/address/${POOL}?cluster=devnet` }, { kind: 'link', url: `https://solscan.io/account/${POOL}?cluster=testnet` }]);
    expect(r.map((x) => x.hint?.key)).toEqual(['resolve.unsupported_link', 'resolve.unsupported_link']);
    expect(m.calls).toHaveLength(0);
  });

  it('RPC key budget: 400 keys, chunks in parallel, later entities get limit_reached', async () => {
    const L = 'abcdefghijkmnopqrstuvwxyz';
    const ent = (n: number) => ({ kind: 'address', value: GIGA.slice(0, 3) + L[n]! + GIGA.slice(4), ocrVariants: Array.from({ length: 64 }, (_, i) => GIGA.slice(0, 3) + L[n]! + L[i % 25]! + L[Math.floor(i / 25)]! + GIGA.slice(6)) });
    const m = mk({}, { cg: () => res(200, { data: [] }) });
    const r = await resolve(m, Array.from({ length: 10 }, (_, n) => ent(n)));
    expect(m.calls.flat().length).toBeLessThanOrEqual(400);
    expect(m.calls.length).toBe(4);
    expect(r.slice(0, 6).every((x) => x.hint?.key !== 'resolve.limit_reached')).toBe(true);
    expect(r.slice(6).every((x) => x.hint?.key === 'resolve.limit_reached')).toBe(true);
  });

  it('CoinGecko budget: 8 calls per request (one reserved for metadata), later tickers get limit_reached', async () => {
    const m = mk({}, { cg: () => res(200, { data: [], included: [] }) });
    const r = await resolve(m, Array.from({ length: 10 }, (_, i) => ({ kind: 'ticker', symbol: `T${i}` })));
    expect(m.urls).toHaveLength(7); // 8 minus the slot reserved for tokens/multi: one rwas/list shared by all tickers, six searches
    expect(r.map((x) => x.hint?.key)).toEqual([...Array(6).fill('resolve.ticker_not_found'), 'resolve.limit_reached', 'resolve.limit_reached', 'resolve.limit_reached', 'resolve.limit_reached']);
  });

  it('metadata of many candidates uses tokens/multi, at most 50 per call', async () => {
    const L = 'abcdefghijkmnopqrstuvwxyz';
    const many = Array.from({ length: 50 }, (_, i) => GIGA.slice(0, 4) + L[i % 25]! + L[Math.floor(i / 25)]! + GIGA.slice(6));
    const chain = Object.fromEntries(many.map((k) => [k, mint]));
    const m = mk(chain);
    await resolve(m, many.map((value) => ({ kind: 'address', value })));
    expect(m.urls.filter((u) => u.includes('/tokens/multi/'))).toHaveLength(1); // 50 candidates fit one call
    expect(m.urls).toHaveLength(1);
  });

  it('56 candidates (7 entities of 8 variants) split into tokens/multi calls of 50 and 6 addresses', async () => {
    const L = 'abcdefghijkmnopqrstuvwxyz';
    const many = Array.from({ length: 56 }, (_, i) => GIGA.slice(0, 4) + L[i % 25]! + L[Math.floor(i / 25)]! + GIGA.slice(6));
    const m = mk(Object.fromEntries(many.map((k) => [k, mint])));
    await resolve(m, Array.from({ length: 7 }, (_, e) => ({ kind: 'address', value: many[e * 8]!, ocrVariants: many.slice(e * 8 + 1, e * 8 + 8) })));
    const multi = m.urls.filter((u) => u.includes('/tokens/multi/')).map((u) => new URL(u, 'http://x').pathname.split('/tokens/multi/')[1]!.split(',').length);
    expect(multi.sort((a, b) => b - a)).toEqual([50, 6]);
  });

  it('body limits: 413 above the size of 50 / 20 maximal entities', async () => {
    const m = mk({});
    const big = { entities: [{ kind: 'link', url: `https://dexscreener.com/${'a'.repeat(200_000)}` }] };
    expect((await post(m.app, '/v1/resolve', big)).statusCode).toBe(413);
    expect((await post(m.app, '/v1/resolve/quick', { entities: [{ kind: 'link', url: `https://dexscreener.com/${'a'.repeat(90_000)}` }] })).statusCode).toBe(413);
    const max = { entities: Array.from({ length: 50 }, () => ({ kind: 'address', value: GIGA, ocrVariants: Array(64).fill(OTHER) })) };
    expect((await post(m.app, '/v1/resolve', max)).statusCode).toBe(200);
  });

  it('a hanging RPC answers 200 unknown/rpc_unavailable within the timeout', async () => {
    const m = mk({}, { hang: true });
    const t0 = Date.now();
    const r = await resolve(m, [{ kind: 'address', value: GIGA }]);
    expect(r[0]).toMatchObject({ type: 'unknown', hint: { key: 'resolve.rpc_unavailable' } });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('truncated address goes through token_index; a database error is local to the entity', async () => {
    const db = (rows: unknown[] | Error) => ({ select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => { if (rows instanceof Error) throw rows; return rows; } }) }) }) }) });
    const row = { mint: GIGA, symbol: 'GIGA', name: 'GIGA', lastSeen: new Date() };
    const ent = { kind: 'truncated', prefix: GIGA.slice(0, 4), suffix: GIGA.slice(-4) };
    const [hit] = await resolve(mk({}, { db: db([row]), cg: (u) => res(200, u.includes('/tokens/multi/') ? multi : {}) }), [ent], { contextTickers: [] });
    expect(hit).toMatchObject({ type: 'token', confidence: 'medium', candidates: [{ address: GIGA }] });
    const [withTicker] = await resolve(mk({}, { db: db([row]), cg: () => res(200, { data: [], included: [] }) }), [ent], { contextTickers: ['giga'] });
    expect(withTicker).toMatchObject({ type: 'token', confidence: 'high' });
    const r = await resolve(mk({ [GIGA]: mint }, { db: db(new Error('db down')) }), [ent, { kind: 'address', value: GIGA }]);
    expect(r[0]).toMatchObject({ type: 'unknown', hint: { key: 'resolve.index_unavailable' } });
    expect(r[1]!.type).toBe('token');
  });

  it('quick is guarded by its own auth entry', async () => {
    const m = mk({});
    expect((await post(m.app, '/v1/resolve/quick', { entities: [{ kind: 'ticker', symbol: 'A' }] }, null)).statusCode).toBe(401);
    expect((await post(m.app, '/v1/resolve/quick', { entities: [{ kind: 'ticker', symbol: 'A' }] }, 'wrong')).statusCode).toBe(401);
  });

  const pools = (n: number, hit: number, sym = 'GIGA') => {
    const L = 'abcdefghijkmnopqrstuvwxyz';
    const addrs = Array.from({ length: n }, (_, i) => (i === hit ? GIGA : GIGA.slice(0, 4) + L[i]! + GIGA.slice(5, -1) + 'z'));
    return {
      data: addrs.map((a, i) => ({ attributes: { reserve_in_usd: String(1000 - i) }, relationships: { base_token: { data: { id: `solana_${a}` } } } })),
      included: addrs.map((a, i) => ({ id: `solana_${a}`, type: 'token', attributes: { address: a, symbol: i === hit ? sym : 'OTHER', name: 'n' } })),
    };
  };

  it('a low-liquidity clone ranked 9th is still found, by ticker and by truncated address', async () => {
    const m = mk({}, { cg: (u) => res(200, u.includes('/tokens/multi/') ? multi : pools(10, 8)) });
    const [t] = await resolve(m, [{ kind: 'ticker', symbol: 'GIGA' }]);
    expect(t!.candidates.map((c) => c.address)).toEqual([GIGA]);
    const [tr] = await resolve(m, [{ kind: 'truncated', prefix: GIGA.slice(0, 4), suffix: GIGA.slice(-4) }], { contextTickers: ['GIGA'] });
    expect(tr).toMatchObject({ type: 'token', candidates: [{ address: GIGA }] });
  });

  it('transaction mints that are not base58 or are missing are dropped, the batch still answers', async () => {
    const sig = '5'.repeat(88);
    const [r] = await resolve(mk({}, { tx: { [sig]: ['raw'] } }), [{ kind: 'link', url: `https://solscan.io/tx/${sig}` }]);
    expect(r).toMatchObject({ type: 'tx', candidates: [] });
  });

  it('cache hits take no CoinGecko slot: ten identical tickers cost one call, six cached mints give six levels with no HTTP', async () => {
    const store = new Map<string, string>();
    const cache: CgCache = { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } };
    const t = mk({}, { cg: () => res(200, { data: [], included: [] }), cache });
    const r = await resolve(t, Array.from({ length: 10 }, () => ({ kind: 'ticker', symbol: 'SAME' })));
    expect(t.urls).toHaveLength(2); // the pool search and rwas/list, once each
    expect(r.every((x) => x.hint?.key === 'resolve.ticker_not_found')).toBe(true);

    const L = 'abcdefghijkmnopqrstuvwxyz';
    const mints = Array.from({ length: 6 }, (_, i) => GIGA.slice(0, 4) + L[i]! + GIGA.slice(5));
    const warm = mk(Object.fromEntries(mints.map((k) => [k, mint])), { cache });
    const ents = mints.map((value) => ({ kind: 'address', value }));
    for (const part of [ents.slice(0, 3), ents.slice(3)]) await post(warm.app, '/v1/resolve/quick', { entities: part }); // 8 CoinGecko calls per request = 4 verdicts
    await new Promise((r2) => setTimeout(r2, 20)); // cache writes are not awaited by the client
    const hot = mk({}, { cache, cg: () => res(500), rpcFail: true });
    const q = routes.resolveQuick.response.parse((await post(hot.app, '/v1/resolve/quick', { entities: ents })).json());
    expect(q.results.map((x) => x.level)).toEqual(Array(6).fill('DANGER'));
    expect(hot.urls).toHaveLength(0);
    expect(hot.calls).toHaveLength(0); // a cached verdict needs no RPC either
  });

  it('quick chip reads the feed record like the X-ray (scry-9t0.98): CLEAN without it, DANGER with it, CAUTION with a warn card', async () => {
    const clean = (u: string) => (u.includes('/info') ? res(200, { data: { attributes: { ...tokenInfo.data.attributes } } }) : res(200, market));
    const chip = async (flag?: LpFlag) => {
      const store = new Map<string, string>();
      const cache: CgCache = { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } };
      if (flag) await writeLpFlag(new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(1000) }), GIGA, flag);
      const q = routes.resolveQuick.response.parse((await post(mk({ [GIGA]: mint }, { cg: clean, cache }).app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }] })).json());
      return q.results[0]!.level;
    };
    const rec = { at: '2026-12-12T12:00:00.000Z', usd: 50_000, lastMs: Date.parse('2026-12-12T11:50:00Z') };
    expect(await chip()).toBe('CLEAN');
    expect(await chip({ ...rec, pct: 50, level: 'DANGER' })).toBe('DANGER');
    expect(await chip({ ...rec, pct: 20, level: 'CAUTION' })).toBe('CAUTION');
  });

  it('quick deadline: a hung RPC or a hung CoinGecko never greys out cached chips', async () => {
    const store = new Map<string, string>();
    const cache: CgCache = { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } };
    await post(mk({ [GIGA]: mint }, { cache }).app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }] });
    await new Promise((r2) => setTimeout(r2, 20));
    const ents = [{ kind: 'address', value: GIGA }, { kind: 'address', value: OTHER }];
    for (const o of [{ hang: true }, { hangCg: true }]) {
      const m = mk({ [OTHER]: mint }, { cache, rpcMs: 5000, ...o });
      const t0 = Date.now();
      const q = routes.resolveQuick.response.parse((await post(m.app, '/v1/resolve/quick', { entities: ents })).json());
      expect(Date.now() - t0).toBeLessThan(1000);
      expect(q.results[0]).toEqual({ index: 0, mint: GIGA, level: 'DANGER' });
      expect(q.results[1]!.level).toBeNull();
    }
  });

  it('a cache whose reads never resolve cannot hang either route', async () => {
    const dead: CgCache = { get: () => new Promise(() => {}), set: async () => {} };
    const m = mk({ [GIGA]: mint }, { cache: dead, cg: () => res(200, { data: [], included: [] }) });
    const t0 = Date.now();
    const r = await resolve(m, [{ kind: 'ticker', symbol: 'ZZZ' }]);
    expect(r[0]!.hint?.key).toBe('resolve.market_data_unavailable'); // the call itself also reads the dead cache, bounded by the budget
    expect(Date.now() - t0).toBeLessThan(1500);
    const t1 = Date.now();
    const q = routes.resolveQuick.response.parse((await post(m.app, '/v1/resolve/quick', { entities: [{ kind: 'address', value: GIGA }] })).json());
    expect(Date.now() - t1).toBeLessThan(500);
    expect(q.results).toHaveLength(1);
  });

  it('transaction lookups: none on quick, at most 3 on resolve, in parallel with the account fetch under one deadline', async () => {
    const sigs = ['1', '2', '3', '4'].map((c) => '5'.repeat(87) + c);
    const links = sigs.map((sg) => ({ kind: 'link', url: `https://solscan.io/tx/${sg}` }));
    const m = mk({}, { tx: Object.fromEntries(sigs.map((sg) => [sg, [GIGA]])) });
    const r = await resolve(m, links);
    expect(m.txCalls).toHaveLength(3);
    expect(r.map((x) => x.candidates.length)).toEqual([1, 1, 1, 0]);
    const q = mk({}, { tx: { [sigs[0]!]: [GIGA] } });
    await post(q.app, '/v1/resolve/quick', { entities: links.slice(0, 1) });
    expect(q.txCalls).toHaveLength(0);
    const h = mk({}, { hang: true, rpcMs: 1000 });
    const t0 = Date.now();
    await resolve(h, [{ kind: 'address', value: GIGA }, links[0]]);
    expect(Date.now() - t0).toBeLessThan(1800); // one deadline (1000 ms), not two in a row (2000 ms+); the slack covers a loaded machine
  });

  it('one CoinGecko slot is reserved for candidate metadata even when tickers use the rest', async () => {
    const m = mk({ [GIGA]: mint }, { cg: (u) => res(200, u.includes('/tokens/multi/') ? multi : { data: [], included: [] }) });
    const r = await resolve(m, [...Array.from({ length: 8 }, (_, i) => ({ kind: 'ticker', symbol: `T${i}` })), { kind: 'address', value: GIGA }]);
    expect(r[8]!.candidates[0]).toMatchObject({ symbol: 'GIGA', name: 'GIGA' });
  });
});

describe('createClusterRpc', () => {
  it('builds one client per cluster without touching the network', () => {
    const f = createClusterRpc({ SOLANA_RPC_URL: undefined, HELIUS_API_KEY: undefined, HELIUS_MAINNET_URL: 'https://m.example', HELIUS_DEVNET_URL: 'https://d.example' });
    expect(f('mainnet')).toBe(f('mainnet'));
    expect(f('devnet')).not.toBe(f('mainnet'));
  });
});
