// capture: raw CoinGecko bodies of one incident window, byte for byte, plus manifest.json in the format replay.ts reads.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseLiquidityEvents, parseTrades } from '../../../apps/server/src/detector/cgshapes.js';
import { SOL, type Api, type Query } from './api.js';

const WSOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const DEFAULT_MAX_PAGES = 30; // a window that needs more fails (see CutError) instead of being silently cut
const OHLCV_LIMIT = 1000; // the maximum (measured live)
const LIQ_PER_PAGE = 50; // the maximum (measured live)

export type CaptureOpts = { pool: string; from: number; to: number; slug: string; out: string; mint?: string; allowRepo?: boolean; maxPages?: number; now?: () => number };
/** A paging loop hit the page cap with the window not yet covered: the pack would be cut, so nothing is written. */
export class CutError extends Error {}

export type CaptureResult = { dir: string; mint: string; files: string[]; calls: number };

/** True when `dir` (or its nearest existing parent) is inside a git work tree. */
export function insideGitWorkTree(dir: string): boolean {
  let d = resolve(dir);
  while (!existsSync(d) && dirname(d) !== d) d = dirname(d);
  try { return execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: d, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() === 'true'; } catch { return false; }
}

const nextCursor = (doc: unknown): string | undefined => {
  const c = (doc as { meta?: { next_cursor?: unknown } } | undefined)?.meta?.next_cursor;
  return typeof c === 'string' && c !== '' ? c : undefined;
};

export async function capture(api: Api, o: CaptureOpts): Promise<CaptureResult> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(o.slug)) throw new Error('--slug may only contain letters, digits, "-" and "_"');
  if (!(o.from < o.to)) throw new Error('--from must be before --to');
  if (!o.allowRepo && insideGitWorkTree(o.out)) throw new Error('--out is inside a git work tree: real packs stay outside the repository until the secret scanner allowlist lands (pass --allow-repo to override)');
  const dir = join(resolve(o.out), o.slug);
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} already exists and is not empty`);
  const maxPages = o.maxPages ?? DEFAULT_MAX_PAGES;
  const cut = (endpoint: string, oldest: number | undefined) => new CutError(`${endpoint}: stopped at ${maxPages} pages with data left; oldest time reached ${oldest !== undefined && Number.isFinite(oldest) ? new Date(oldest).toISOString() : 'unknown'}, window starts ${new Date(o.from).toISOString()}. Raise --max-pages or narrow the window. Nothing was written.`);
  const fromSec = Math.floor(o.from / 1000), toSec = Math.ceil(o.to / 1000);

  const bodies: { endpoint: string; params: Query; file: string; text: Buffer }[] = [];
  const add = (endpoint: string, file: string, params: Query, text: Buffer) => bodies.push({ endpoint, params, file, text });
  const parse = (b: Buffer): unknown => JSON.parse(b.toString('utf8').replace(/^\uFEFF/, '')); // for paging only; the stored bytes are never touched

  const poolQ: Query = { include: 'base_token,quote_token,dex' };
  const poolText = await api.raw(`${SOL}/pools/${o.pool}`, poolQ);
  add('pools', 'pool.json', poolQ, poolText);
  const mint = o.mint ?? mintOf(parse(poolText));
  if (!mint) throw new Error('cannot tell the token of the pool from its answer: pass --mint');

  // ohlcv/second: newest first; page back with before_timestamp (inclusive) until a candle at or before the window start
  let before = toSec;
  for (let n = 1; n <= maxPages; n++) {
    const q: Query = { aggregate: 1, limit: OHLCV_LIMIT, before_timestamp: before, currency: 'usd', token: mint };
    const text = await api.raw(`${SOL}/pools/${o.pool}/ohlcv/second`, q);
    add('ohlcv/second', `ohlcv_second_${n}.json`, q, text);
    const rows = ((parse(text) as { data?: { attributes?: { ohlcv_list?: unknown[][] } } }).data?.attributes?.ohlcv_list ?? []);
    const oldest = Math.min(...rows.map((r) => Number(r[0])));
    if (rows.length < OHLCV_LIMIT || !Number.isFinite(oldest) || oldest <= fromSec) break;
    if (n === maxPages) throw cut('ohlcv/second', oldest * 1000);
    before = oldest - 1;
  }

  // trades/range: bounded by from/to, newest first, 100 a page, meta.next_cursor
  let cursor: string | undefined;
  for (let n = 1; n <= maxPages; n++) {
    const q: Query = { from: fromSec, to: toSec, ...(cursor ? { cursor } : {}) };
    const text = await api.raw(`${SOL}/pools/${o.pool}/trades/range`, q);
    add('trades/range', `trades_range_${n}.json`, q, text);
    const doc = parse(text);
    cursor = nextCursor(doc);
    if (!cursor) break;
    if (n === maxPages) throw cut('trades/range', Math.min(...parseTrades(doc).map((t) => t.at)));
  }

  // liquidity_events: every kind (adds make the LP insiders), newest first, back to the window start
  cursor = undefined;
  for (let n = 1; n <= maxPages; n++) {
    const q: Query = { per_page: LIQ_PER_PAGE, ...(cursor ? { cursor } : {}) };
    const text = await api.raw(`${SOL}/pools/${o.pool}/liquidity_events`, q);
    add('liquidity_events', `liquidity_events_${n}.json`, q, text);
    const doc = parse(text);
    cursor = nextCursor(doc);
    const oldest = Math.min(...parseLiquidityEvents(doc).map((e) => e.at));
    if (!cursor || oldest <= o.from) break;
    if (n === maxPages) throw cut('liquidity_events', oldest);
  }

  const infoQ: Query = {}, holdersQ: Query = { holders: 20 }, tradersQ: Query = { traders: 50, sort: 'realized_pnl_usd_desc', include_address_label: true };
  add('tokens/info', 'token_info.json', infoQ, await api.raw(`${SOL}/tokens/${mint}/info`, infoQ));
  add('top_holders', 'top_holders.json', holdersQ, await api.raw(`${SOL}/tokens/${mint}/top_holders`, holdersQ));
  add('top_traders', 'top_traders.json', tradersQ, await api.raw(`${SOL}/tokens/${mint}/top_traders`, tradersQ));

  mkdirSync(dir, { recursive: true });
  for (const b of bodies) writeFileSync(join(dir, b.file), b.text);
  const manifest = {
    slug: o.slug, mint, pool: o.pool, captured_at: new Date((o.now ?? Date.now)()).toISOString(),
    files: bodies.map((b) => ({ endpoint: b.endpoint, params: b.params, file: b.file, sha256: createHash('sha256').update(b.text).digest('hex') })),
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
  return { dir, mint, files: bodies.map((b) => b.file), calls: api.calls() };
}

/** The token that is not wSOL or USDC: the base token unless it is one of them. */
function mintOf(doc: unknown): string | undefined {
  const rel = (doc as { data?: { relationships?: Record<string, { data?: { id?: string } }> } }).data?.relationships ?? {};
  const ids = ['base_token', 'quote_token'].map((k) => rel[k]?.data?.id?.replace(/^solana_/, '')).filter((x): x is string => !!x);
  return ids.find((a) => a !== WSOL && a !== USDC) ?? ids[0];
}
