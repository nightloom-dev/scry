import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CgFetch } from '../../../apps/server/src/cg/client.js';
import { loadPack } from '../../../apps/server/src/detector/replay.js';
import { makeApi } from './api.js';
import { capture } from './capture.js';
import { main } from './cli.js';

const KEY = 'FAKE-KEY-for-tests-only';
const POOL = 'ScrySynthPoo111111111111111111111111111111';
const MINT = 'ScrySynth1111111111111111111111111111111111';
const T0 = Date.parse('2026-12-01T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const tmp: string[] = [];
const dirOf = () => { const d = mkdtempSync(join(tmpdir(), 'dc-')); tmp.push(d); return d; };
afterEach(() => { for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** Bodies with odd whitespace and non-ASCII text on purpose: a re-serialiser would change them. */
const bodies = {
  pool: `{ "data" : { "attributes": { "reserve_in_usd": "1000.5" }, "relationships": { "base_token": {"data": {"id": "solana_${MINT}"}}, "quote_token": {"data": {"id": "solana_So11111111111111111111111111111111111111112"}}, "dex": {"data": {"id": "pumpswap"}} } } }\n`,
  info: '{"data":{"attributes":{"name":"Café Coin","symbol":"CAFE","normalized_total_supply":"1000000"}}}',
  holders: '{"data":{"attributes":{"holders":[]}}}',
  traders: '{"data":{"attributes":{"traders":[]}}}',
};
const trade = (i: number) => ({ id: `t${i}`, type: 'trade', attributes: { block_timestamp: iso(T0 + i * 1000), tx_hash: `fake-${i}`, tx_from_address: 'FakeTrader11111111111111111111111111111111', kind: 'sell', volume_in_usd: '1.0', from_token_amount: '10', to_token_amount: '1' } });
const liq = (i: number) => ({ attributes: { block_timestamp: iso(T0 + i * 60_000), tx_hash: `fake-l${i}`, tx_from_address: 'FakeRemover1111111111111111111111111111111111', kind: 'remove', volume_in_usd: '100' } });

type Seen = { url: string; headers: Record<string, string> };
function fakeFetch(seen: Seen[], o: { liqPages?: unknown[][]; body?: (path: string) => Buffer | undefined; endless?: boolean } = {}): CgFetch {
  return async (url, init) => {
    seen.push({ url, headers: init.headers });
    const u = new URL(url), p = u.pathname, q = u.searchParams;
    let text: string;
    if (o.endless && p.endsWith('/trades/range')) text = `{"data":[${JSON.stringify(trade(1))}],"meta":{"next_cursor":"more"}}`;
    else if (o.endless && p.endsWith('/liquidity_events')) text = `{"data":[${JSON.stringify(liq(5))}],"meta":{"next_cursor":"more"}}`;
    else if (p.endsWith('/ohlcv/second')) text = JSON.stringify({ data: { attributes: { ohlcv_list: [[T0 / 1000 + 5, 1, 1, 1, 1, 1], [T0 / 1000 + 4, 1, 1, 1, 1, 1]] } } });
    else if (p.endsWith('/trades/range')) text = q.get('cursor') ? `{"data":[${JSON.stringify(trade(2))}],\n"meta":{"next_cursor":null}}` : `{"data":[${JSON.stringify(trade(1))}],\n"meta":{"next_cursor":"cur-2"}}`;
    else if (p.endsWith('/liquidity_events')) {
      const pages = o.liqPages ?? [[liq(1)]];
      const n = q.get('cursor') ? Number(q.get('cursor')!.slice(2)) : 0;
      text = JSON.stringify({ data: pages[n], meta: { next_cursor: n + 1 < pages.length ? `lp${n + 1}` : null } });
    } else if (p.endsWith('/info')) text = bodies.info;
    else if (p.endsWith('/top_holders')) text = bodies.holders;
    else if (p.endsWith('/top_traders')) text = bodies.traders;
    else text = bodies.pool;
    const buf = o.body?.(p) ?? Buffer.from(text);
    return { status: 200, headers: { get: () => null }, json: async () => JSON.parse(text), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer };
  };
}

describe('capture', () => {
  it('writes raw bodies byte for byte, a manifest loadPack accepts, matching sha256, and no key anywhere', async () => {
    const seen: Seen[] = [], out = dirOf();
    const api = makeApi({ key: KEY, fetch: fakeFetch(seen), pauseMs: 0 });
    const r = await capture(api, { pool: POOL, from: T0, to: T0 + 600_000, slug: 'fake-incident', out, now: () => T0 + 700_000 });
    expect(r.mint).toBe(MINT);
    const dir = join(out, 'fake-incident');
    expect(readFileSync(join(dir, 'pool.json'), 'utf8')).toBe(bodies.pool);
    expect(readFileSync(join(dir, 'token_info.json'), 'utf8')).toBe(bodies.info);
    expect(readFileSync(join(dir, 'trades_range_2.json'), 'utf8')).toBe(`{"data":[${JSON.stringify(trade(2))}],\n"meta":{"next_cursor":null}}`);
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    expect(m).toMatchObject({ slug: 'fake-incident', mint: MINT, pool: POOL, captured_at: iso(T0 + 700_000) });
    for (const f of m.files) expect(f.sha256).toBe(createHash('sha256').update(readFileSync(join(dir, f.file))).digest('hex'));
    expect(m.files.map((f: { endpoint: string }) => f.endpoint).sort()).toEqual(['liquidity_events', 'ohlcv/second', 'pools', 'tokens/info', 'top_holders', 'top_traders', 'trades/range', 'trades/range']);
    const pack = loadPack(dir);
    expect(pack.events.filter((e) => e.type === 'trade')).toHaveLength(2);
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8')).not.toContain(KEY);
    expect(seen.every((s) => s.headers['x-cg-pro-api-key'] === KEY)).toBe(true);
    expect(r.calls).toBe(8); // pool, ohlcv, trades x2, liquidity, info, holders, traders
  });

  it('pages liquidity_events back until the window start and stops there', async () => {
    const seen: Seen[] = [], out = dirOf();
    // newest page first; the second page reaches the window start (event at T0 - 60 s), so a third page is never asked
    const pages = [[liq(9), liq(8)], [liq(-1), liq(0)], [liq(-5)]];
    await capture(makeApi({ key: KEY, fetch: fakeFetch(seen, { liqPages: pages }), pauseMs: 0 }), { pool: POOL, from: T0 - 30_000, to: T0 + 600_000, slug: 'p', out });
    expect(seen.filter((s) => s.url.includes('/liquidity_events'))).toHaveLength(2);
  });

  it('fails (exit 1, no pack directory) when trades/range hits the page cap with a cursor left', async () => {
    const out = dirOf(), lines: string[] = [];
    const io = { env: { COINGECKO_API_KEY: KEY }, out: (s: string) => lines.push(s), err: (s: string) => lines.push(s), fetch: fakeFetch([], { endless: true }), pauseMs: 0 };
    const code = await main(['capture', '--pool', POOL, '--from', iso(T0 - 3_600_000), '--to', iso(T0 + 600_000), '--slug', 'cut', '--out', out, '--max-pages', '3'], io);
    expect(lines.join('\n')).toMatch(/trades\/range: stopped at 3 pages.*oldest time reached 2026-12-01T12:00:01/);
    expect(code).toBe(1);
    expect(readdirSync(out)).toEqual([]);
  });

  it('the cap error names liquidity_events when only that endpoint is cut', async () => {
    const out = dirOf(), seen: Seen[] = [];
    const f = fakeFetch(seen, { liqPages: Array.from({ length: 5 }, (_, i) => [liq(100 - i)]) });
    await expect(capture(makeApi({ key: KEY, fetch: f, pauseMs: 0 }), { pool: POOL, from: T0 - 3_600_000, to: T0 + 600_000, slug: 'c', out, maxPages: 2 })).rejects.toThrow(/liquidity_events: stopped at 2 pages/);
    expect(readdirSync(out)).toEqual([]);
  });

  it('stores the served bytes: a BOM and an invalid UTF-8 byte survive, and the sha256 is over those bytes', async () => {
    const out = dirOf();
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(bodies.info)]);
    const bad = Buffer.concat([Buffer.from('{"data":{"attributes":{"holders":[],"x":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}}}')]);
    const f = fakeFetch([], { body: (p) => (p.endsWith('/info') ? bom : p.endsWith('/top_holders') ? bad : undefined) });
    const r = await capture(makeApi({ key: KEY, fetch: f, pauseMs: 0 }), { pool: POOL, from: T0, to: T0 + 1000, slug: 'bytes', out });
    expect(readFileSync(join(r.dir, 'token_info.json')).equals(bom)).toBe(true);
    expect(readFileSync(join(r.dir, 'top_holders.json')).equals(bad)).toBe(true);
    const m = JSON.parse(readFileSync(join(r.dir, 'manifest.json'), 'utf8'));
    expect(m.files.find((x: { file: string }) => x.file === 'token_info.json').sha256).toBe(createHash('sha256').update(bom).digest('hex'));
  });

  it('cli: --pool and --mint must be base58 addresses (exit 2)', async () => {
    const lines: string[] = [], out = dirOf();
    const io = { env: { COINGECKO_API_KEY: KEY }, out: (s: string) => lines.push(s), err: (s: string) => lines.push(s), fetch: fakeFetch([]), pauseMs: 0 };
    for (const bad of ['../x', 'a?b=c']) {
      expect(await main(['capture', '--pool', bad, '--from', '1', '--to', '2', '--slug', 's', '--out', out], io)).toBe(2);
      expect(await main(['capture', '--pool', POOL, '--mint', bad, '--from', '1', '--to', '2', '--slug', 's', '--out', out], io)).toBe(2);
    }
    expect(lines.join('\n')).toMatch(/must be a base58 Solana address/);
    expect(readdirSync(out)).toEqual([]);
  });

  it('refuses an out directory inside a git work tree unless --allow-repo', async () => {
    const inRepo = join(process.cwd(), '.dc-test-out');
    const api = makeApi({ key: KEY, fetch: fakeFetch([]), pauseMs: 0 });
    try {
      await expect(capture(api, { pool: POOL, from: T0, to: T0 + 1000, slug: 'x', out: inRepo })).rejects.toThrow(/git work tree/);
      expect(api.calls()).toBe(0);
      mkdirSync(inRepo, { recursive: true });
      await expect(capture(api, { pool: POOL, from: T0, to: T0 + 1000, slug: 'x', out: inRepo, allowRepo: true })).resolves.toBeTruthy();
    } finally { rmSync(inRepo, { recursive: true, force: true }); }
  });

  it('refuses a bad slug, an inverted window and a non-empty target', async () => {
    const out = dirOf();
    const api = makeApi({ key: KEY, fetch: fakeFetch([]), pauseMs: 0 });
    await expect(capture(api, { pool: POOL, from: T0, to: T0 + 1, slug: '../x', out })).rejects.toThrow(/slug/);
    await expect(capture(api, { pool: POOL, from: T0 + 1, to: T0, slug: 'x', out })).rejects.toThrow(/before/);
    await capture(api, { pool: POOL, from: T0, to: T0 + 1000, slug: 'x', out });
    await expect(capture(api, { pool: POOL, from: T0, to: T0 + 1000, slug: 'x', out })).rejects.toThrow(/not empty/);
  });

  it('cli: without a key find and capture exit 2 with a message, key never printed', async () => {
    const lines: string[] = [];
    const io = { env: {}, out: (s: string) => lines.push(s), err: (s: string) => lines.push(s) };
    expect(await main(['find'], io)).toBe(2);
    expect(await main(['capture', '--pool', POOL, '--from', '1', '--to', '2', '--slug', 's', '--out', '/tmp/x'], io)).toBe(2);
    expect(lines.join('\n')).toMatch(/COINGECKO_API_KEY is not set/);
  });
});
