import { afterEach, describe, expect, it, vi } from 'vitest';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import { buildApp } from '../api/app.js';
import { prefetchTopTraders, topTradersRequest } from './prefetch.js';
import { memoMintAccount } from './mint-memo.js';
import { DEEP_SOURCE_TIMEOUT_MS } from './rules.config.js';
import type { AuthDeps } from '../auth/index.js';
import { MINT, OTHER, TOKEN, searchDoc, getJson, infoDoc, res, splMint, withOver, fake, tradersDoc, type Table, memRedis } from './testkit.js';
import { generateKeyPairSync } from 'node:crypto';

// scry-9t0.105: a deep source slower than the 4 s answer budget keeps running and lands in the cache; top_traders is asked ahead of time.
const re = (s: string) => new RegExp(s);
const deepUrl = `/v1/xray/token/${MINT}/deep`;
const mapCache = (): CgCache => { const m = new Map<string, string>(); return { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: string) => { m.set(k, v); return 'OK'; } } as unknown as CgCache; };
afterEach(() => { vi.useRealTimers(); });

/** An app whose upstream answers `slow` URLs after `delayMs` (honouring the abort signal like fetch does). */
function harness(over: Table = [], slow: { re: RegExp; ms: number; status?: number } | undefined = undefined) {
  const base = fake(withOver(over));
  const calls: string[] = [];
  const aborts: Array<{ url: string; afterMs: number }> = []; // when the client gave up on a slow call, from its start
  const governor = new CreditGovernor(100_000);
  const fetch: CgFetch = (url, init) => {
    calls.push(url);
    const go = () => base.fetch(url, init);
    if (!slow || !slow.re.test(url)) return go();
    return new Promise((ok, no) => {
      const t = setTimeout(() => (slow.status ? ok(res(slow.status) as never) : ok(go() as never)), slow.ms);
      const t0 = Date.now();
      init.signal.addEventListener('abort', () => { clearTimeout(t); aborts.push({ url, afterMs: Date.now() - t0 }); no(new Error('aborted')); });
    });
  };
  const cg = new CgClient({ apiKey: 'k', cache: mapCache(), governor, fetch, sleep: async () => {} });
  const key = generateKeyPairSync('ed25519').privateKey;
  const auth = { installExists: async (t: string) => t === TOKEN, jwtKey: key, redis: memRedis(), prefix: 't:' } as unknown as AuthDeps;
  const logs: string[] = [];
  const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth, cg, xray: { mintAccount: splMint } }, { logger: { level: 'info', stream: { write: (m: string) => { logs.push(m); } } } });
  const line = () => logs.map((l) => JSON.parse(l) as Record<string, any>).filter((l) => l.msg === 'xray sources').at(-1); // eslint-disable-line @typescript-eslint/no-explicit-any
  return { app, calls, aborts, governor, cg, line, topCalls: () => calls.filter((u) => u.includes('top_traders')).length };
}
const traders = tradersDoc([[100, 10], [100, 10]]);

describe('deep: a late source lands in the cache', () => {
  it('top_traders answering after 6 s: partial at the budget, the next request is complete with no second upstream call', async () => {
    vi.useFakeTimers();
    const h = harness([[re('top_traders'), traders]], { re: /top_traders/, ms: 6000 });
    const first = getJson(h.app, deepUrl);
    await vi.advanceTimersByTimeAsync(4100);
    const r1 = await first;
    expect(r1.status).toBe(200);
    expect(r1.body.verdict.partial).toBe(true);
    expect(h.line()!.failed).toContainEqual({ source: 'top_traders', code: 'timeout' });
    await vi.advanceTimersByTimeAsync(2500); // the call finishes after the answer and is cached
    const second = getJson(h.app, deepUrl);
    await vi.advanceTimersByTimeAsync(10);
    const r2 = await second;
    expect(r2.body.verdict.partial).toBe(false);
    expect(h.topCalls()).toBe(1);
  });

  it('a second request while the first call still runs joins it (single flight)', async () => {
    vi.useFakeTimers();
    const h = harness([[re('top_traders'), traders]], { re: /top_traders/, ms: 6000 });
    const a = getJson(h.app, deepUrl);
    await vi.advanceTimersByTimeAsync(4100);
    await a;
    const b = getJson(h.app, deepUrl);
    await vi.advanceTimersByTimeAsync(4100);
    await b;
    expect(h.topCalls()).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
  });

  it('a late rejection is handled: no unhandled rejection, no retry chain of long timeouts', async () => {
    vi.useFakeTimers();
    const seen: unknown[] = [];
    const on = (e: unknown) => seen.push(e);
    process.on('unhandledRejection', on);
    const h = harness([[re('top_traders'), traders]], { re: /top_traders/, ms: 6000, status: 500 });
    const p = getJson(h.app, deepUrl);
    await vi.advanceTimersByTimeAsync(4100);
    expect((await p).body.verdict.partial).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.runOnlyPendingTimersAsync();
    process.off('unhandledRejection', on);
    expect(seen).toEqual([]);
  });

  it('a call that outlives its own 15 s limit is not repeated', async () => {
    vi.useFakeTimers();
    const h = harness([], { re: /top_traders/, ms: 100_000 });
    const p = getJson(h.app, deepUrl);
    await vi.advanceTimersByTimeAsync(4100);
    await p;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(h.topCalls()).toBe(1);
  });
});

describe('the 15 s limit and no timeout retry', () => {
  const cand: Table = [[/search\/pools/, searchDoc([{ a: OTHER }])]]; // one clone candidate: tokens/multi and its info are asked
  const cases: Array<[string, RegExp, (h: ReturnType<typeof harness>) => Promise<unknown>, Table?]> = [
    ['fetchDoc (token info)', /\/tokens\/[^/]+\/info/, (h) => getJson(h.app, deepUrl)],
    ['readRange (trades/range)', /trades\/range/, (h) => getJson(h.app, deepUrl)],
    ['clones (search pages)', /search\/pools/, (h) => getJson(h.app, deepUrl)],
    ['clones (tokens/multi)', /tokens\/multi/, (h) => getJson(h.app, deepUrl), cand],
    ['clones (candidate info)', new RegExp(`/tokens/${OTHER}/info`), (h) => getJson(h.app, deepUrl), cand],
    ['the prefetch', /top_traders/, async (h) => prefetchTopTraders(h.cg, [MINT])],
  ];
  it.each(cases)('%s gives up after 15 s and is not repeated', async (_n, rx, go, over = []) => {
    vi.useFakeTimers();
    const h = harness(over, { re: rx, ms: 1_000_000 });
    const p = go(h);
    await vi.advanceTimersByTimeAsync(4100);
    await p;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.aborts.length).toBeGreaterThan(0);
    for (const a of h.aborts) expect(a.afterMs).toBe(15_000);
    // exactly one call per URL: a repeated call would be aborted at 15 s too, so comparing the counts of calls and aborts caught nothing
    const urls = h.calls.filter((u) => rx.test(u));
    expect(new Set(urls).size).toBe(urls.length);
    expect(h.aborts.map((a) => a.url).sort()).toEqual([...urls].sort());
  });
});

describe('top_traders prefetch', () => {
  it('fast X-Ray asks once at priority 3 with the deep slot key; a deep request after it makes no top_traders call; the answer is unchanged', async () => {
    const h = harness([[re('top_traders'), traders]]);
    const p3 = h.governor.byPriority[3];
    const r = await getJson(h.app, `/v1/xray/token/${MINT}`);
    await vi.waitFor(() => expect(h.topCalls()).toBe(1));
    expect(r.status).toBe(200);
    expect(h.governor.byPriority[3] - p3).toBe(1);
    expect(h.calls.find((u) => u.includes('top_traders'))).toContain(topTradersRequest(MINT).path);
    await getJson(h.app, `/v1/xray/token/${MINT}`); // cached: no second call
    expect(h.topCalls()).toBe(1);
    await getJson(h.app, deepUrl); // same cache key
    expect(h.topCalls()).toBe(1);
  });

  it('not awaited: an upstream that never answers does not delay the fast answer; a refused or failing prefetch changes nothing', async () => {
    const hang = harness([[re('top_traders'), 'hang']]);
    expect((await getJson(hang.app, `/v1/xray/token/${MINT}`)).status).toBe(200);
    const bad = harness([[re('top_traders'), 500]]);
    const r = await getJson(bad.app, `/v1/xray/token/${MINT}`);
    const ok = await getJson(harness([[re('top_traders'), traders]]).app, `/v1/xray/token/${MINT}`);
    expect(r.status).toBe(200);
    expect({ ...r.body.verdict, dataAsOf: 0 }).toEqual({ ...ok.body.verdict, dataAsOf: 0 });
  });

  it('refused by the real governor in p3_off: no fetch, no flight, no P3 charge; a P1 call for the same key still goes out', async () => {
    const governor = new CreditGovernor(100, () => 0);
    governor.charge(1, 6); // 6 % of the day's budget spent at second 0: ahead of the pace by more than 5 %
    expect(governor.level()).toBe('p3_off');
    const fetched: string[] = [];
    const cg = new CgClient({ apiKey: 'k', cache: mapCache(), governor, fetch: async (u) => { fetched.push(u); return res(200, traders) as never; }, sleep: async () => {} });
    prefetchTopTraders(cg, [MINT]);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetched).toEqual([]);
    expect((cg as unknown as { inflight: Map<string, unknown> }).inflight.size).toBe(0);
    expect(governor.byPriority[3]).toBe(0);
    const q = topTradersRequest(MINT);
    await cg.get(q.path, q.query, { ttlSec: q.ttlSec, priority: 1 });
    expect(fetched).toHaveLength(1);
  });

  it('one call per token however often it is listed', async () => {
    const h = harness([[re('top_traders'), traders]], { re: /top_traders/, ms: 1000 });
    vi.useFakeTimers();
    prefetchTopTraders(h.cg, [MINT, MINT]);
    prefetchTopTraders(h.cg, [MINT]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.topCalls()).toBe(1);
  });
});

describe('mint account memo: limits', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('keeps at most 500 mints: the oldest is read again, the newest is not', async () => {
    let n = 0;
    const m = memoMintAccount(async () => { n++; return { owner: 'o', dataB64: 'd' }; });
    for (let i = 0; i <= 500; i++) await m(`k${i}`);
    expect(n).toBe(501);
    await m('k500'); expect(n).toBe(501);
    await m('k0'); expect(n).toBe(502);
  });
  it('a read that never answers is given up after the shared 15 s limit, once more, then rejects', async () => {
    vi.useFakeTimers();
    let n = 0;
    const m = memoMintAccount(() => { n++; return new Promise(() => {}); });
    let settled = false;
    const p = m('a').then(() => 'ok', () => 'rejected').finally(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(14_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(15_100); // first attempt gave up at 15 s, the second at 30 s
    expect(await p).toBe('rejected');
    expect(n).toBe(2);
    expect(DEEP_SOURCE_TIMEOUT_MS).toBe(15_000);
  });
  it('"no account" is not remembered for 60 s', async () => {
    let n = 0;
    const m = memoMintAccount(async () => { n++; return null; });
    await m('a'); await m('a');
    expect(n).toBe(2);
  });
});

describe('mint account memo', () => {
  it('a late "no account" answer does not drop the entry a newer call made meanwhile', async () => {
    let t = 0, n = 0;
    const gates: Array<(v: null | { owner: string; dataB64: string }) => void> = [];
    const m = memoMintAccount(() => { n++; return new Promise((ok) => { gates.push(ok); }); }, { now: () => t, ttlMs: 1000 });
    const first = m('a'); // pending
    t = 2000; // its entry is stale: the next call starts a new read and replaces it
    const second = m('a');
    expect(n).toBe(2);
    gates[0]!(null); // the old read ends with "no account": the newer entry must stay
    await first;
    expect(m('a')).toBe(second);
    expect(n).toBe(2);
    gates[1]!({ owner: 'o', dataB64: 'd' });
  });
  it('shares concurrent calls, remembers a good answer, retries once, forgets a failure', async () => {
    let n = 0, fail = 0, t = 0;
    const read = vi.fn(async () => { n++; if (fail-- > 0) throw new Error('rpc'); return { owner: 'o', dataB64: 'd' }; });
    const m = memoMintAccount(read, { now: () => t, ttlMs: 1000 });
    await Promise.all([m('a'), m('a')]);
    expect(n).toBe(1);
    await m('a'); expect(n).toBe(1);
    t = 1500; await m('a'); expect(n).toBe(2);
    fail = 1; t = 5000; await expect(m('b')).resolves.toBeTruthy(); expect(n).toBe(4); // one failure, one retry
    fail = 5; await expect(m('c')).rejects.toThrow(); n = 0; fail = 0;
    await m('c'); expect(n).toBe(1); // a failure is not remembered
  });
});

describe('news and insights shapes', () => {
  const coin: Table = [[re('/info'), infoDoc({ coingecko_coin_id: 'giga' })]];
  const ask = async (doc: unknown) => {
    const h = harness([...coin, [re('/insights'), doc as never], [re('/news'), doc as never]]);
    const r = await getJson(h.app, deepUrl);
    return { r, line: h.line() };
  };
  it.each([['empty list', { data: [] }], ['empty object', {}], ['data object without items', { data: {} }], ['no title in items', { data: [{ posted_at: 1 }] }]])('%s is nothing to show, not a failure', async (_n, doc) => {
    const { r, line } = await ask(doc);
    expect(r.body.verdict.partial).toBe(false);
    expect(r.body.verdict.facts.map((f: { rule: string }) => f.rule)).toEqual([]); // no empty N01/N02 fact reaches the client
    expect(JSON.stringify(r.body)).not.toMatch(/fact\.(news|insight)/);
    expect(line?.failed ?? []).not.toContainEqual(expect.objectContaining({ source: 'insights' }));
    expect(line?.failed ?? []).not.toContainEqual(expect.objectContaining({ source: 'news' }));
  });
  it('a body that is not a document is still a parse failure', async () => {
    const { line } = await ask('<html>nope</html>');
    expect(line!.failed).toContainEqual({ source: 'insights', code: 'parse' });
  });
});
