// Cache TTLs in seconds per endpoint kind, SPEC 5.3 table. Callers may still pass an explicit ttlSec.
export const CG_TTL = {
  tokenInfo: 300,
  tokenMarket: 30,
  tokensMulti: 60,
  tokenPrice: 10,
  pool: 30,
  searchPools: 300,
  megafilter: 300,
  // SPEC 5.10 says 5 minutes; to stay near 3.6k credits a day only fresh graduates refresh that often (docs/spec/ASSUMPTIONS.md A-75)
  discoverFresh: 300,
  discoverCleanGainers: 900,
  discoverLpDumps: 900,
  discoverStocks: 900,
  discoverRadar: 900,
  trendingPools: 120,
  newPools: 120,
  tokenTrades: 10,
  poolTradesLive: 5, // the live card polls every 10 s: each tick must read fresh data
  poolTradesRange: 3600, // completed windows only
  liquidityEvents: 15,
  discoverLiquidity: 900, // SPEC 5.10: LP-dump lookups for the top-20 trending pools run once in 15 minutes
  ohlcvSecond: 5,
  ohlcvMinute: 60,
  topHolders: 120,
  holdersChart: 1800,
  topTraders: 300,
  wallet: 120, // spec says 1-2 min; upper bound
  rwa: 600,
  news: 600,
  insights: 600,
  coin: 300,
  dexes: 86_400,
  publicTreasury: 3600,
} as const;
export type CgTtlKind = keyof typeof CG_TTL;

/**
 * Minimum Redis lifetime of every cached entry, whatever TTL its writer asked for. It equals the longest TTL any reader uses on a key that a
 * shorter-TTL writer may also write (900 s today: the Discover liquidity events). Freshness is decided at read time by the caller's own ttlSec.
 */
export const CG_CACHE_KEEP_SEC = 900;

/** How long a 404 for a mint is remembered (`negativeTtlSec`): a repeated request for an unknown mint costs no paid call, a token that gets listed is picked up within a minute. */
export const CG_NEGATIVE_TTL_SEC = 60;
