import { CG_TTL } from '../cg/ttl.js';

// Every number of Discover (SPEC 5.10) lives here. "SPEC" = given by the spec; "ASSUMED" = our choice (listed in the task report).
export const DISCOVER_PRIORITY = 3 as const; // SPEC 5.3: P3 = Discover and background jobs
export const DISCOVER_LIMIT = 20; // ASSUMED: items per feed
export const DISCOVER_CACHE_PREFIX = 'discover:v1:';
/** Feed refresh period per filter, seconds (lead decision: only fresh graduates every 5 minutes, the rest every 15). */
export const FEED_TTL_SEC = {
  fresh: CG_TTL.discoverFresh, clean_gainers: CG_TTL.discoverCleanGainers, lp_dumps: CG_TTL.discoverLpDumps, stocks: CG_TTL.discoverStocks, radar: CG_TTL.discoverRadar,
} as const;

export const FRESH_MAX_AGE_HOURS = 24; // SPEC: pool_created_hour_max=24
export const GAINERS_MIN_RESERVE_USD = 50_000; // SPEC
export const GAINERS_MIN_VOLUME_24H_USD = 100_000; // SPEC
export const GAINERS_CANDIDATES = 5; // ASSUMED: tokens that get a verdict (2 calls each: info + market)

export const LP_POOLS = 20; // SPEC: top-20 trending pools
export const TRENDING_SORT = 'h1_trending'; // megafilter sort of fresh graduates and LP dumps
export const STOCKS_SORT = 'h24_volume_usd_desc'; // ASSUMED: a stock feed ordered by 24 h volume, highest first
export const LP_WINDOW_SEC = 3600; // SPEC: "LP dumps (1h)"
export const LP_EVENTS_PER_PAGE = 50; // SPEC 5.3 liquidity_events row
export const LP_MIN_PCT = 20; // ASSUMED: smallest removed share of liquidity worth listing
export const LP_DANGER_PCT = 40; // ASSUMED: at or above this the item is DANGER, below it CAUTION

export const ENRICH_MAX_MINTS = 30; // SPEC 5.3: tokens/multi takes up to 30
export const RADAR_WINDOW_SEC = 3600; // SPEC: checks and votes "per hour"
export const RADAR_MIN_ACTIVITY = 1; // ASSUMED: checks + votes needed to appear

/** Prefix of `sgt_mint` for development SGTs (SGT_DEV_ALLOWLIST): such rows never enter the public radar. The radar module owns this constant; the lead unifies it with this one. */
export const DEV_SGT_PREFIX = 'dev:';

/** An incomplete feed (a source failed or was late) is remembered this long, so a degraded source is retried at most once a minute. */
export const INCOMPLETE_FEED_TTL_SEC = 60;
