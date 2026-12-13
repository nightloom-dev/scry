// CoinGecko Pro client (SPEC 5.3): Redis cache, single-flight, retries, 4 s timeout, credit governor.
// Plain fetch (not the SDK): every HTTP call must pass through our cache key, timeout and credit accounting.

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

/** Tracks credits per UTC day and tells which priorities may still spend. In memory: one per process. */
// ponytail: per-process counter (api and worker count separately); move to a Redis INCRBY if the 15k budget drifts.
// The spec gives no numbers for "ahead of the spending pace": shares of the daily budget (assumptions A-64, A-65).
export const P3_OFF_AHEAD = 0.05;
export const P2_POLL_AHEAD = 0.1;

export class CreditGovernor {
  readonly byPriority: Record<Priority, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  private day = -1;

  constructor(
    private readonly budget: number,
    private readonly now: () => number = Date.now,
    // spend allowed ahead of the linear pace before degrading, as a share of the budget
  ) {}

  private roll(): number {
    const t = this.now();
    const d = Math.floor(t / DAY_MS);
    if (d !== this.day) {
      this.day = d;
      for (const p of [0, 1, 2, 3] as const) this.byPriority[p] = 0;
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
}

const realFetch: CgFetch = (url, init) => fetch(url, init);

export class CgClient {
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
    const running = this.inflight.get(key);
    if (running) return running as Promise<CgResult<T>>;
    const p = this.load<T>(key, rel, opts).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  /** Governor refused: no flight slot is created; a cached answer is still free, otherwise `budget` error. */
  private async denied<T>(key: string, opts: CgGetOptions): Promise<CgResult<T>> {
    const hit = opts.ttlSec > 0 ? await this.cacheGet<T>(key, opts.ttlSec) : undefined;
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

  private async load<T>(key: string, rel: string, opts: CgGetOptions): Promise<CgResult<T>> {
    if (opts.ttlSec > 0) {
      const hit = await this.cacheGet<T>(key, opts.ttlSec);
      if (hit !== undefined) return hit;
    }
    const body = await this.fetchWithRetry(rel, opts.priority);
    const fetchedAt = new Date(this.now()).toISOString();
    if (opts.ttlSec > 0) {
      // Not awaited: a slow or dead Redis must not delay an answer we already paid for.
      void Promise.resolve()
        .then(() => this.o.cache.set(key, JSON.stringify({ d: body, t: fetchedAt }), 'PX', Math.max(opts.ttlSec, CG_CACHE_KEEP_SEC) * 1000))
        .catch((e: unknown) => this.log('cg cache write failed', e));
    }
    return { data: body as T, fetchedAt };
  }

  private async fetchWithRetry(rel: string, priority: Priority): Promise<unknown> {
    let last: CgError | undefined;
    for (let attempt = 1; attempt <= CG_MAX_RETRIES + 1; attempt++) {
      if (attempt > 1) await this.sleep(this.backoff(attempt, last));
      this.o.governor.charge(priority); // every HTTP attempt is billed, conservatively
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      let failure: CgError;
      try {
        const res = await this.fetchFn(this.baseUrl + rel, {
          headers: { 'x-cg-pro-api-key': this.o.apiKey!, accept: 'application/json' }, // key guarded in get()
          signal: ctl.signal,
        });
        if (res.status >= 200 && res.status < 300) return await res.json();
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
            ? new CgError('timeout', `coingecko timeout after ${this.timeoutMs} ms`)
            : new CgError('network', 'coingecko network error'); // original message dropped: may carry URL/headers
        }
      } finally {
        clearTimeout(timer);
      }
      last = failure;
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
