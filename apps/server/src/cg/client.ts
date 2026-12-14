// CoinGecko Pro client (SPEC 5.3): Redis cache, single-flight, retries, 4 s timeout, credit governor.
// Plain fetch (not the SDK): every HTTP call must pass through our cache key, timeout and credit accounting.

import { randomBytes } from 'node:crypto';
import { within } from '../api/errors.js';
import { backoffMs } from '../backoff.js';
import { CG_CACHE_KEEP_SEC } from './ttl.js';

export const CG_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
export const CG_TIMEOUT_MS = 4000;
export const CG_MAX_RETRIES = 3; // spec 5.3: up to 3 retries on 429/5xx, so 4 attempts in total
export const DAY_MS = 86_400_000;
/** A cache read slower than this is a miss: Redis trouble must never stall a request. */
export const CACHE_READ_TIMEOUT_MS = 500;

/** P0 incident attribution, P1 user X-Ray, P2 live cards, P3 Discover and background jobs. */
export type Priority = 0 | 1 | 2 | 3;
export type GovernorLevel = 'ok' | 'p3_off' | 'p2_poll' | 'exhausted';

export type CgFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  body?: { cancel(): Promise<unknown> } | null;
  json(): Promise<unknown>;
  /** Only needed for `raw` gets (real fetch responses have it). */
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

/** The slice of ioredis we use; a Redis instance satisfies it. */
export interface CgCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttlMs: number): Promise<unknown>;
}

/** A response plus the time it was really fetched from CoinGecko (not the time of a cache hit). */
export interface CgResult<T> { data: T; fetchedAt: string }

export class CgError extends Error {
  retryAfterMs?: number;
  constructor(
    readonly code: 'config' | 'budget' | 'http' | 'timeout' | 'network',
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** The slice of ioredis the shared governor needs (one Lua call per sync). */
export interface GovernorRedis { eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown> }

/** How often a shared governor pushes its unpushed spend and reads the shared total back. */
export const CG_SYNC_MS = 5000;
/** A sync (and the first one at start) that Redis does not answer within this is treated as failed. */
export const CG_SYNC_TIMEOUT_MS = 500;
const SHARED_TTL_MS = 2 * DAY_MS;
// Hash `<prefix>cg:credits:<utc day number>`, fields p0..p3 = tenths of a credit (integers: HINCRBY is exact, a WS message
// is 0.1 and float increments would drift). Push the deltas, refresh the TTL, return the four totals: one round trip.
const SYNC_LUA = `local k=KEYS[1]
local f='s:'..ARGV[6]
local seq=tonumber(ARGV[7])
if seq>tonumber(redis.call('HGET',k,f) or '0') then
  for i=1,4 do local d=tonumber(ARGV[i]) if d~=0 then redis.call('HINCRBY',k,'p'..(i-1),d) end end
  redis.call('HSET',k,f,seq)
end
redis.call('PEXPIRE',k,ARGV[5])
return redis.call('HMGET',k,'p0','p1','p2','p3')`;

export interface SharedGovernorOptions { redis: GovernorRedis; prefix?: string; syncMs?: number; timeoutMs?: number }
type Tenths = [number, number, number, number];
interface Job { seq: number; day: number; t: Tenths }

/**
 * Tracks credits per UTC day and tells which priorities may still spend.
 *
 * Plain `new CreditGovernor(budget, clock)` is purely local. With `shared` (api and worker pass it) the day's spend of all
 * processes lives in Redis (`<prefix>cg:credits:<day>`, TTL 2 days) and `byPriority`/`spent`/`level()` use a local view:
 * last known shared total + this process's spend not yet pushed. The hot path (`charge`, `allows`, `level`) never touches
 * Redis; a timer every CG_SYNC_MS pushes the unpushed delta and reads the total back (`start()` also syncs once, bounded by
 * the timeout, so a restart continues from the day's spend; `stop()` pushes a last time).
 *
 * Staleness and overshoot: a process sees the others' spend up to CG_SYNC_MS + CG_SYNC_TIMEOUT_MS (5.5 s) late, so with N
 * processes one threshold can be passed by at most (N-1) x (one process's spend in 5.5 s). At the budget's average pace
 * (16 000/day = 0.19 credit/s) that is about 1 credit per process; even at an assumed 500 calls/min CoinGecko rate limit
 * it is about 46 credits per other process (0.3% of 16 000, against a 5% = 800 credit P3 threshold). Redis down: every
 * process counts locally as before the sync existed (no bound), and pushes its delta when Redis is back (exactly once).
 * Exactly-once push: every push is a job (process id, seq, day, delta). A job whose reply did not come (lost, timed out, Redis
 * down) is kept whole and retried with the SAME seq before any newer job is sent; the Lua script applies a job only if its seq
 * is greater than the hash field `s:<id>` and stores it, so a retry, or a timed-out command that ioredis delivers later, changes
 * nothing: an ambiguous push is counted exactly once. The `s:<id>` fields are not read as credits (the reader takes p0..p3
 * only); there is one per process start per day (about 12 bytes each; 100 restarts a day add 100 fields), gone with the key
 * after 2 days. What can still be miscounted: a process that dies with unpushed spend loses it. While Redis answers that is at most one sync
 * period of its own spend (about 1 credit at the average pace of 0.19/s, up to ~42 at the 500 calls/min limit); if Redis is down
 * at shutdown, all spend since the outage began is lost to the shared count.
 * Rollover: spend is keyed by the process's own UTC day; at midnight the unpushed delta of the old day is pushed to the OLD
 * day's key (dropped if that day is more than one day old) and never to the new day; clock skew between processes only
 * moves a few seconds of spend between two day keys.
 */
// The spec gives no numbers for "ahead of the spending pace": shares of the daily budget (assumptions A-64, A-65).
export const P3_OFF_AHEAD = 0.05;
export const P2_POLL_AHEAD = 0.1;

export class CreditGovernor {
  readonly byPriority: Record<Priority, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  private day = -1;
  private readonly unpushed: Tenths = [0, 0, 0, 0]; // credits of the current day not in Redis yet
  private pending: Job[] = []; // jobs not acknowledged yet, in seq order; retried whole, oldest first
  private seq = 0;
  private readonly id = randomBytes(6).toString('hex');
  private syncing: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    private readonly budget: number,
    private readonly now: () => number = Date.now,
    private readonly shared?: SharedGovernorOptions,
  ) {}

  private roll(): number {
    const t = this.now();
    const d = Math.floor(t / DAY_MS);
    if (d !== this.day) {
      if (this.shared && this.day >= 0) {
        const job = this.take(this.day);
        if (job) this.pending = [...this.pending, job].sort((x, y) => x.seq - y.seq);
        this.pending = this.pending.filter((j) => j.day >= d - 1);
      }
      this.day = d;
      for (const p of [0, 1, 2, 3] as const) { this.byPriority[p] = 0; this.unpushed[p] = 0; }
    }
    return (t - d * DAY_MS) / DAY_MS;
  }

  get spent(): number {
    this.roll();
    return this.byPriority[0] + this.byPriority[1] + this.byPriority[2] + this.byPriority[3];
  }

  level(): GovernorLevel {
    const frac = this.roll();
    const spent = this.spent;
    if (spent >= this.budget) return 'exhausted';
    const ahead = spent - this.budget * frac;
    if (ahead > P2_POLL_AHEAD * this.budget) return 'p2_poll';
    if (ahead > P3_OFF_AHEAD * this.budget) return 'p3_off';
    return 'ok';
  }

  /** P2 live streams switch from WebSocket to polling `pools/{p}` every 15 s when true. */
  get pollInsteadOfWs(): boolean {
    const l = this.level();
    return l === 'p2_poll' || l === 'exhausted';
  }

  allows(p: Priority): boolean {
    const l = this.level();
    // No hard stop (lead decision): P0-P2 always allowed and counted; P2 degrades to polling via pollInsteadOfWs.
    return p === 3 ? l === 'ok' : true;
  }

  charge(p: Priority, credits = 1): void {
    this.roll();
    this.byPriority[p] += credits;
    this.unpushed[p] += credits;
  }

  /** Shared mode: learn today's total (bounded wait) and start the periodic sync. No-op without `shared`. */
  async start(): Promise<void> {
    if (!this.shared || this.timer || this.stopped) return;
    this.timer = setInterval(() => void this.sync(), this.shared.syncMs ?? CG_SYNC_MS);
    this.timer.unref();
    await this.sync();
  }

  /** Stop the timer and push once more. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (!this.shared) return;
    await this.syncing;
    await this.sync();
  }

  /** Push the unpushed delta and read the shared total. Never rejects; a failed push keeps the delta. */
  sync(): Promise<void> {
    if (!this.shared) return Promise.resolve();
    this.syncing ??= this.doSync().finally(() => { this.syncing = undefined; });
    return this.syncing;
  }

  /** The unpushed spend of `day` as a job with the next seq, or undefined when there is none. */
  private take(day: number): Job | undefined {
    const t = [0, 0, 0, 0] as Tenths;
    for (const p of [0, 1, 2, 3] as const) { t[p] = Math.round(this.unpushed[p] * 10); this.unpushed[p] -= t[p] / 10; }
    return t.some((x) => x) ? { seq: ++this.seq, day, t } : undefined;
  }

  private async doSync(): Promise<void> {
    this.roll();
    // Unacknowledged jobs first, whole and oldest first; a failure stops here, so a newer job is never sent before an older one
    // is acknowledged. A second job for one day exists only after a rollover (the old day's last delta): the seq order covers it.
    while (this.pending[0]) {
      const job = this.pending[0];
      let total: Tenths;
      try { total = await this.push(job); } catch { return; }
      this.pending = this.pending.filter((j) => j !== job); // roll() may have added a job meanwhile: do not shift blindly
      this.view(job, total);
    }
    const job = this.take(this.day) ?? { seq: 0, day: this.day, t: [0, 0, 0, 0] as Tenths }; // seq 0 = read only
    try { this.view(job, await this.push(job)); } catch {
      if (job.seq > 0) this.pending = [...this.pending, job].sort((x, y) => x.seq - y.seq); // keep it whole for the retry
    }
  }

  /** The reply is the shared total of the job's day: today's becomes the local view (shared total + spend since the take). */
  private view(job: Job, total: Tenths): void {
    if (job.day === this.day) for (const p of [0, 1, 2, 3] as const) this.byPriority[p] = total[p] / 10 + this.unpushed[p];
  }

  private async push(job: Job): Promise<Tenths> {
    const sh = this.shared!;
    const key = `${sh.prefix ?? 'scry:'}cg:credits:${job.day}`;
    let to: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, rej) => { to = setTimeout(() => rej(new Error('cg sync timeout')), sh.timeoutMs ?? CG_SYNC_TIMEOUT_MS); });
    try {
      const r = (await Promise.race([sh.redis.eval(SYNC_LUA, 1, key, ...job.t, SHARED_TTL_MS, this.id, job.seq), timeout])) as unknown[];
      return [0, 1, 2, 3].map((i) => Number(r[i] ?? 0)) as Tenths;
    } finally { clearTimeout(to); }
  }
}

export interface CgClientOptions {
  apiKey: string | undefined; // from config; missing = every call fails with a config CgError
  cache: CgCache;
  governor: CreditGovernor;
  fetch?: CgFetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  baseUrl?: string;
  timeoutMs?: number;
  keyPrefix?: string;
  now?: () => number; // wall clock for `fetchedAt`
  log?: (msg: string, err: unknown) => void; // default no-op
}

export interface CgGetOptions {
  /** TTL of the cached response in seconds; 0 disables the cache. */
  ttlSec: number;
  priority: Priority;
  /** Per-attempt timeout for this call only (default: the client's). */
  timeoutMs?: number;
  /** A timed-out attempt is not repeated (default false: a timeout is retried like a 5xx). 429, 5xx and network errors are retried either way. For calls with a long `timeoutMs`, where a second attempt would only double the wait and the credits. */
  noTimeoutRetry?: boolean;
  /** Resolve the body bytes exactly as received (a Buffer: no decoding, parsing or re-serialising); never cached. For recording tools. */
  raw?: boolean;
  /**
   * Remember a 404 answer for this many seconds (default: not at all). A repeated call within the window throws the same 404 `CgError`
   * without a paid request. For lookups that anyone can aim at made-up ids (a mint CoinGecko does not know).
   */
  negativeTtlSec?: number;
}

const realFetch: CgFetch = (url, init) => fetch(url, init);

export class CgClient {
  private active = 0; // upstream fetches (with retries) in progress
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly fetchFn: CgFetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly prefix: string;
  private readonly now: () => number;
  private readonly log: (msg: string, err: unknown) => void;

  constructor(private readonly o: CgClientOptions) {
    this.fetchFn = o.fetch ?? realFetch;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = o.random ?? Math.random;
    this.baseUrl = o.baseUrl ?? CG_BASE_URL;
    this.timeoutMs = o.timeoutMs ?? CG_TIMEOUT_MS;
    this.prefix = o.keyPrefix ?? 'cg:';
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => {});
  }

  /** GET `path` (starting with `/`) with query params; returns parsed JSON. Key is never part of the cache key. */
  private keyOf(path: string, query: Record<string, string | number | boolean | undefined>) {
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const rel = qs ? `${path}?${qs}` : path;
    return { rel, key: this.prefix + rel };
  }

  /** The credit governor's level, for a route that must make no call at all when it is `exhausted`. */
  level(): GovernorLevel { return this.o.governor.level(); }

  /** Resolves when no `get` is in flight (or after `maxMs`): shutdown waits for retries that still charge credits. */
  async drain(maxMs: number): Promise<void> {
    const end = Date.now() + maxMs;
    while (this.active > 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  }

  /** A small record kept in the client's cache beside the CoinGecko documents (a feed's note about a mint), `ttlSec` lifetime. Never throws beyond the cache timeout. */
  putNote(key: string, value: unknown, ttlSec: number): Promise<unknown> {
    return within(Promise.resolve(this.o.cache.set(`${this.prefix}note:${key}`, JSON.stringify(value), 'PX', ttlSec * 1000)), CACHE_READ_TIMEOUT_MS);
  }

  /** The record `putNote` wrote, or undefined (none, expired, broken or a slow cache). No network, no credits. */
  async getNote(key: string): Promise<unknown> {
    try {
      const hit = await within(this.o.cache.get(`${this.prefix}note:${key}`), CACHE_READ_TIMEOUT_MS);
      return hit === null ? undefined : JSON.parse(hit);
    } catch { return undefined; }
  }

  /** Cache-only read: no network, no credits, no governor. An entry older than `ttlSec` is a miss. */
  peek<T = unknown>(path: string, query: Record<string, string | number | boolean | undefined>, ttlSec: number): Promise<CgResult<T> | undefined> {
    return this.cacheGet<T>(this.keyOf(path, query).key, ttlSec);
  }

  /** GET `path` (starting with `/`) with query params; returns parsed JSON. Key is never part of the cache key. */
  get<T = unknown>(path: string, query: Record<string, string | number | boolean | undefined>, opts: CgGetOptions): Promise<CgResult<T>> {
    const { rel, key } = this.keyOf(path, query);
    if (!this.o.apiKey) {
      return Promise.reject(new CgError('config', 'COINGECKO_API_KEY is not set'));
    }
    if (!this.o.governor.allows(opts.priority)) return this.denied<T>(key, opts);
    const fkey = opts.raw ? `${key}#raw` : key;
    const running = this.inflight.get(fkey);
    if (running) return running as Promise<CgResult<T>>;
    const p = this.load<T>(key, rel, opts).finally(() => this.inflight.delete(fkey));
    this.inflight.set(fkey, p);
    return p;
  }

  /** Governor refused: no flight slot is created; a cached answer is still free, otherwise `budget` error. */
  private async denied<T>(key: string, opts: CgGetOptions): Promise<CgResult<T>> {
    const hit = opts.ttlSec > 0 && !opts.raw ? await this.cacheGet<T>(key, opts.ttlSec) : undefined;
    if (hit !== undefined) return hit;
    throw new CgError('budget', `credit budget: P${opts.priority} call denied (${this.o.governor.level()})`);
  }

  // A broken, slow or foreign cache entry, or one older than this caller's TTL (another caller may have written it with a longer one), is a miss.
  private async cacheGet<T>(key: string, ttlSec = Infinity): Promise<CgResult<T> | undefined> {
    try {
      const hit = await within(this.o.cache.get(key), CACHE_READ_TIMEOUT_MS);
      if (hit === null) return undefined;
      const e = JSON.parse(hit) as { d?: T; t?: string };
      const at = typeof e.t === 'string' ? Date.parse(e.t) : NaN;
      return e.d !== undefined && Number.isFinite(at) && this.now() - at <= ttlSec * 1000 ? { data: e.d, fetchedAt: e.t! } : undefined;
    } catch {
      return undefined;
    }
  }

  /** A 404 remembered by `negativeTtlSec`; a broken or slow cache is a miss. */
  private async notFound(key: string): Promise<boolean> {
    try { return (await within(this.o.cache.get(`${key}#404`), CACHE_READ_TIMEOUT_MS)) !== null; } catch { return false; }
  }

  private async load<T>(key: string, rel: string, opts: CgGetOptions): Promise<CgResult<T>> {
    const cached = opts.ttlSec > 0 && !opts.raw;
    if (cached) {
      const hit = await this.cacheGet<T>(key, opts.ttlSec);
      if (hit !== undefined) return hit;
      if (opts.negativeTtlSec && (await this.notFound(key))) throw new CgError('http', `coingecko 404 for ${rel.split('?')[0]}`, 404);
    }
    this.active++;
    let body: unknown;
    try { body = await this.fetchWithRetry(rel, opts.priority, opts.timeoutMs ?? this.timeoutMs, opts.raw, opts.noTimeoutRetry); } catch (e) {
      if (cached && opts.negativeTtlSec && e instanceof CgError && e.status === 404) {
        void Promise.resolve().then(() => this.o.cache.set(`${key}#404`, '1', 'PX', opts.negativeTtlSec! * 1000)).catch((err: unknown) => this.log('cg cache write failed', err));
      }
      throw e;
    } finally { this.active--; }
    const fetchedAt = new Date(this.now()).toISOString();
    if (cached) {
      // Not awaited: a slow or dead Redis must not delay an answer we already paid for.
      void Promise.resolve()
        .then(() => this.o.cache.set(key, JSON.stringify({ d: body, t: fetchedAt }), 'PX', Math.max(opts.ttlSec, CG_CACHE_KEEP_SEC) * 1000))
        .catch((e: unknown) => this.log('cg cache write failed', e));
    }
    return { data: body as T, fetchedAt };
  }

  /** `noTimeoutRetry`: see `CgGetOptions`. */
  private async fetchWithRetry(rel: string, priority: Priority, timeoutMs: number, raw = false, noTimeoutRetry = false): Promise<unknown> {
    let last: CgError | undefined;
    for (let attempt = 1; attempt <= CG_MAX_RETRIES + 1; attempt++) {
      if (attempt > 1) await this.sleep(this.backoff(attempt, last));
      this.o.governor.charge(priority); // every HTTP attempt is billed, conservatively
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      let failure: CgError;
      try {
        const res = await this.fetchFn(this.baseUrl + rel, {
          headers: { 'x-cg-pro-api-key': this.o.apiKey!, accept: 'application/json' }, // key guarded in get()
          signal: ctl.signal,
        });
        if (res.status >= 200 && res.status < 300) {
          if (!raw) return await res.json();
          if (!res.arrayBuffer) throw new CgError('network', 'fetch response has no arrayBuffer()');
          return Buffer.from(await res.arrayBuffer());
        }
        void res.body?.cancel().catch(() => {}); // release the socket before retrying
        const ra = Number(res.headers.get('retry-after'));
        failure = new CgError('http', `coingecko ${res.status} for ${rel.split('?')[0]}`, res.status);
        failure.retryAfterMs = ra > 0 ? ra * 1000 : undefined;
        if (res.status !== 429 && res.status < 500) throw failure; // other 4xx: not retryable
      } catch (e) {
        if (e instanceof CgError) {
          if (e.status !== undefined && e.status !== 429 && e.status < 500) throw e;
          failure = e;
        } else {
          failure = ctl.signal.aborted
            ? new CgError('timeout', `coingecko timeout after ${timeoutMs} ms`)
            : new CgError('network', 'coingecko network error'); // original message dropped: may carry URL/headers
        }
      } finally {
        clearTimeout(timer);
      }
      last = failure;
      if (noTimeoutRetry && failure.code === 'timeout') break;
    }
    throw last!;
  }

  private backoff(attempt: number, err?: CgError): number {
    const hint = err?.retryAfterMs;
    if (hint) return Math.min(hint, 10_000);
    const exp = backoffMs(250, Infinity, attempt - 2); // 250, 500, ...
    return exp + this.random() * exp; // jitter
  }
}
