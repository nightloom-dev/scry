// CoinGecko Pro client (SPEC 5.3): Redis cache, single-flight, retries, 4 s timeout, credit governor.
// Plain fetch (not the SDK): every HTTP call must pass through our cache key, timeout and credit accounting.

export const CG_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
export const CG_TIMEOUT_MS = 4000;
export const CG_MAX_ATTEMPTS = 3; // total HTTP attempts per call (first try + 2 retries)
export const DAY_MS = 86_400_000;

/** P0 incident attribution, P1 user X-Ray, P2 live cards, P3 Discover and background jobs. */
export type Priority = 0 | 1 | 2 | 3;
export type GovernorLevel = 'ok' | 'p3_off' | 'p2_poll' | 'exhausted';

export type CgFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

/** The slice of ioredis we use; a Redis instance satisfies it. */
export interface CgCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttlMs: number): Promise<unknown>;
}

export class CgError extends Error {
  retryAfterMs?: number;
  constructor(
    readonly code: 'budget' | 'http' | 'timeout' | 'network',
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Tracks credits per UTC day and tells which priorities may still spend. In memory: one per process. */
// ponytail: per-process counter (api and worker count separately); move to a Redis INCRBY if the 15k budget drifts.
export class CreditGovernor {
  readonly byPriority: Record<Priority, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  private day = -1;

  constructor(
    private readonly budget: number,
    private readonly now: () => number = Date.now,
    // spend allowed ahead of the linear pace before degrading, as a share of the budget
    private readonly slack = 0.05,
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
    if (ahead > 2 * this.slack * this.budget) return 'p2_poll';
    if (ahead > this.slack * this.budget) return 'p3_off';
    return 'ok';
  }

  /** P2 live streams switch from WebSocket to polling `pools/{p}` every 15 s when true. */
  get pollInsteadOfWs(): boolean {
    const l = this.level();
    return l === 'p2_poll' || l === 'exhausted';
  }

  allows(p: Priority): boolean {
    const l = this.level();
    if (p === 0) return true; // incident attribution is never throttled
    if (l === 'exhausted') return false;
    if (p === 3) return l === 'ok';
    return true; // P1 and P2 (P2 degrades to polling, it still spends REST credits)
  }

  charge(p: Priority, credits = 1): void {
    this.roll();
    this.byPriority[p] += credits;
  }
}

export interface CgClientOptions {
  apiKey: string;
  cache: CgCache;
  governor: CreditGovernor;
  fetch?: CgFetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  baseUrl?: string;
  timeoutMs?: number;
  keyPrefix?: string;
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

  constructor(private readonly o: CgClientOptions) {
    if (!o.apiKey) throw new Error('CgClient: apiKey is required');
    this.fetchFn = o.fetch ?? realFetch;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = o.random ?? Math.random;
    this.baseUrl = o.baseUrl ?? CG_BASE_URL;
    this.timeoutMs = o.timeoutMs ?? CG_TIMEOUT_MS;
    this.prefix = o.keyPrefix ?? 'cg:';
  }

  /** GET `path` (starting with `/`) with query params; returns parsed JSON. Key is never part of the cache key. */
  get<T = unknown>(path: string, query: Record<string, string | number | boolean | undefined>, opts: CgGetOptions): Promise<T> {
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    const rel = qs ? `${path}?${qs}` : path;
    const key = this.prefix + rel;
    const running = this.inflight.get(key);
    if (running) return running as Promise<T>;
    const p = this.load<T>(key, rel, opts).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async load<T>(key: string, rel: string, opts: CgGetOptions): Promise<T> {
    if (opts.ttlSec > 0) {
      const hit = await this.o.cache.get(key);
      if (hit !== null) return JSON.parse(hit) as T;
    }
    if (!this.o.governor.allows(opts.priority)) {
      throw new CgError('budget', `credit budget: P${opts.priority} call denied (${this.o.governor.level()})`);
    }
    const body = await this.fetchWithRetry(rel, opts.priority);
    if (opts.ttlSec > 0) await this.o.cache.set(key, JSON.stringify(body), 'PX', opts.ttlSec * 1000);
    return body as T;
  }

  private async fetchWithRetry(rel: string, priority: Priority): Promise<unknown> {
    let last: CgError | undefined;
    for (let attempt = 1; attempt <= CG_MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) await this.sleep(this.backoff(attempt, last));
      this.o.governor.charge(priority); // every HTTP attempt is billed, conservatively
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      let failure: CgError;
      try {
        const res = await this.fetchFn(this.baseUrl + rel, {
          headers: { 'x-cg-pro-api-key': this.o.apiKey, accept: 'application/json' },
          signal: ctl.signal,
        });
        if (res.status >= 200 && res.status < 300) return await res.json();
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
    const exp = 250 * 2 ** (attempt - 2); // 250, 500, ...
    return exp + this.random() * exp; // jitter
  }
}
