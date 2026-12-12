// Cache TTLs in seconds per endpoint kind, SPEC 5.3 table. Callers may still pass an explicit ttlSec.
export const CG_TTL = {
  tokenInfo: 300,
  tokenMarket: 30,
  tokensMulti: 60,
  tokenPrice: 10,
  pool: 30,
  searchPools: 300,
  megafilter: 300,
  trendingPools: 120,
  newPools: 120,
  tokenTrades: 10,
  poolTradesRange: 3600, // completed windows only
  liquidityEvents: 15,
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
