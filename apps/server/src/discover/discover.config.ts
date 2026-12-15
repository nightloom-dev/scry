import { CG_TTL } from '../cg/ttl.js';

// Every number of Discover lives here. "GIVEN" = given by the spec; "ASSUMED" = our choice.
export const DISCOVER_PRIORITY = 3 as const; // GIVEN: P3 = Discover and background jobs
export const DISCOVER_LIMIT = 20; // ASSUMED: items per feed
export const DISCOVER_CACHE_PREFIX = 'discover:v2:';
/** Feed refresh period per filter, seconds (only fresh graduates every 5 minutes, the rest every 15). */
export const FEED_TTL_SEC = {
  fresh: CG_TTL.discoverFresh, clean_gainers: CG_TTL.discoverCleanGainers, lp_dumps: CG_TTL.discoverLpDumps, stocks: CG_TTL.discoverStocks, radar: CG_TTL.discoverRadar,
} as const;

export const FRESH_MAX_AGE_HOURS = 24; // GIVEN: pool_created_hour_max=24
export const GAINERS_MIN_RESERVE_USD = 50_000; // GIVEN
export const GAINERS_MIN_VOLUME_24H_USD = 100_000; // GIVEN
export const GAINERS_MAX_CHANGE_24H_PCT = 1000; // ASSUMED: a 24 h gain above this is a price artefact of a thin or copycat pool, not a real gain
export const GAINERS_CANDIDATES = 5; // ASSUMED: tokens that get a verdict (2 calls each: info + market)

export const LP_POOLS = 20; // GIVEN: top-20 trending pools
export const TRENDING_SORT = 'h1_trending'; // megafilter sort of fresh graduates and LP dumps
export const STOCKS_SORT = 'h24_volume_usd_desc'; // ASSUMED: a stock feed ordered by 24 h volume, highest first
export const LP_WINDOW_SEC = 3600; // GIVEN: "LP dumps (1h)"
export const LP_EVENTS_PER_PAGE = 50; // GIVEN: the liquidity_events page size
export const LP_MIN_PCT = 20; // ASSUMED: smallest removed share of liquidity worth listing
export const LP_DANGER_PCT = 40; // ASSUMED: at or above this the item is DANGER, below it CAUTION

export const ENRICH_MAX_MINTS = 50; // live limit of tokens/multi: 80 addresses answer 400
export const RADAR_WINDOW_SEC = 3600; // GIVEN: checks and votes "per hour"
export const RADAR_MIN_ACTIVITY = 1; // ASSUMED: checks + votes needed to appear


/** The app gives a request 15 s. A cold feed that is still building after this answers "unavailable"; the build goes on and fills the cache, so the retry is served from it. */
export const DISCOVER_DEADLINE_MS = 12_000;

/** An incomplete feed (a source failed or was late) is remembered this long, so a degraded source is retried at most once a minute. */
export const INCOMPLETE_FEED_TTL_SEC = 60;
