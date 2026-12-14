// Thresholds, penalties, windows and budgets of the X-Ray rules live here, not in rule code (SPEC 5.5.3).
// Numbers marked "spec" come from the spec table; "assumed" ones are ours (see the task report) and calibrate on drill packs.
export const RULES_VERSION = 'r1-fast';
export const RULES_VERSION_DEEP = 'r2';
export const LEVEL_DANGER_BELOW = 40;
export const LEVEL_CAUTION_BELOW = 70;
export const PENALTY = { R01: 25, critical: 65 } as const; // one critical rule alone lands below LEVEL_DANGER_BELOW
export const FAST_PATH_BUDGET_MS = 2000; // SPEC 5.5.1: a source slower than this counts as failed
/** trades/range (R18) is read newest first, 100 rows per page, following `meta.next_cursor`. R18 (rules.smart.ts, the only consumer of these trades)
 *  looks at the first RULE.R18.slots slots after the earliest buy, so only the first RANGE_WINDOW_SEC seconds of the pool are requested:
 *  10 s: block_number advances about 46 per 10 s (live pages), a margin over the 2 slots read in case the first buy comes a few seconds after the pool is created.
 *  A normal launch fits in one page = 1 credit (the whole 600 s window needed 12-26 pages). A busier window follows the cursor up to
 *  RANGE_MAX_PAGES (worst case 3 credits per X-Ray, ~+2 on the ~21 calls of a deep X-Ray (5 search pages, 1 tokens/multi, 3 candidate infos)); a window not exhausted by then, or by the
 *  end of the deep budget, is a failed source (partial): R18 must never judge the newest trades as if they were the earliest. */
export const RANGE_WINDOW_SEC = 10;
export const RANGE_MAX_PAGES = 3;
/** CoinGecko's indexer lags 1-10 s: a window counts as closed (long cache TTL) only this long after its `to`. */
export const RANGE_LAG_MARGIN_SEC = 60;
/** `from` starts this many seconds before pool_created_at: if the endpoint treats `from` as exclusive, buys in the creation second (the typical bundle)
 *  would drop out. No trade can precede the creation, so nothing else changes and R18 still takes the lowest slots of what it gets. */
export const RANGE_FROM_SLACK_SEC = 5;
/** CoinGecko limits (spike S4): top_holders above 40 answers 401; tokens/multi takes 50 addresses. */
export const TOP_HOLDERS_MAX = 40;
export const MULTI_MAX_ADDRESSES = 50;
/** Per-call limit of the deep sources: a call slower than the 4 s answer budget keeps running after the answer and lands in the cache, so the next request is complete.
 *  Live 14.12: a cold `top_traders` takes 3-10 s at CoinGecko, 24-39 ms once it has been computed there. */
export const DEEP_SOURCE_TIMEOUT_MS = 15_000;
/** CgGetOptions of every deep source call and of the prefetch: the long limit, and a call that hits it is not repeated. */
export const DEEP_CALL = { timeoutMs: DEEP_SOURCE_TIMEOUT_MS, noTimeoutRetry: true } as const;
/** The Discover feed asks for `top_traders` ahead of time for its first items only: 5 per build keeps the five warm feeds near 140 P3 calls an hour (all 20 would be about 500). */
export const DISCOVER_PREFETCH_MAX = 5;
export const DEEP_PATH_BUDGET_MS = 4000; // SPEC 5.5.2: "2-4 s"; the whole deep path, sources included
export const WALLET_BUDGET_MS = 4000; // assumed: the spec gives no budget for the wallet route
export const RWA_BUDGET_MS = 4000; // assumed
export const TICKER_BUDGET_MS = 4000; // assumed
/** Real CoinGecko DEX ids; override with env CG_DEX_IDS (SPEC 5.3 DEX row). Any other id maps to `other`. */
export const DEFAULT_DEX_IDS = { pumpswap: 'pumpswap', damm_v2: 'meteora-damm-v2' } as const;
export type DexIds = { pumpswap?: string; damm_v2?: string };

/** A CoinGecko-listed, GeckoTerminal-verified token at or above this market cap is "established": the structural rules below describe it but do not score it. */
export const ESTABLISHED = { minMarketCapUsd: 50_000_000, softRules: ['R01', 'R02', 'R04', 'R09', 'R12', 'R15', 'R16', 'R17'] } as const;

/** Deep rules R04-R18 (SPEC 5.5.3). `pts` are penalty points taken from the score of 100. */
export const RULE = {
  R04: { topN: 10, highPct: 50, midPct: 30, highPts: 20, midPts: 10, poolLabelRe: /pool|liquidity|amm|vault|raydium|meteora|orca|pump|\blp\b/i /* assumed; "LP" is the live label of a pool */ },
  R05: { highPct: 10, midPct: 5, highPts: 15, midPts: 7 },
  R06: { windowSec: 1800, sharePct: 20 }, // critical
  R07: { windowSec: 3600, criticalPct: 20, warnPct: 10, warnPts: 15, eventsPerPage: 50 },
  R08: { lockedBelowPct: 50, pts: 10 },
  R09: { young1hSec: 3600, young24hSec: 86_400, pts1h: 10, pts24h: 5 },
  R10: { low: 10_000, mid: 50_000, lowPts: 15, midPts: 5 },
  R12: { traders: 5, minSold: 3, soldRatio: 0.8, pts: 20 },
  R13: { priceUpPct: 30, pts: 15, lookbackSec: 86_400 },
  R14: { sellersToBuyers: 2.5, minTraders: 20 /* fewer buyers + sellers in 5 minutes is too small a sample to call sell pressure */, pts: 10 },
  R15: { gtBelow: 50, pts: 10 },
  R16: { minTokens: 3, pts: 20 },
  R18: { slots: 2, supplyPct: 20, pts: 15 }, // the first slots of the pool (SPEC 5.5.2), see RANGE_WINDOW_SEC
  R11: { ambiguousGap: 10 },
} as const;

/** Canonical-token score (SPEC 5.4.2): weights are the spec's, the normalisation caps are assumed. */
export const CLONE_SCORE = {
  coinId: 40, gtVerified: 20, reserve: 15, age: 15, holders: 10,
  reserveCapUsd: 10_000_000, ageCapHours: 24 * 90, holdersCap: 100_000,
  searchPages: 5, // SPEC 5.4.2: pages 1-5 (ticker route)
  // SPEC 5.4.2: the canonical token is defined on pages 1-5, so the deep clone rule reads them all. Measured on the live server 14.12: symbol searches return full pages,
  // so a smaller depth (it was 2, to save credits) left the candidate list cut and made every deep verdict partial.
  searchPagesDeep: 5,
  searchPageSize: 20, // assumed: a page with fewer results is the last one, paging stops
  multiMax: 50, // = MULTI_MAX_ADDRESSES (declared above, live limit 50)
  infoTopN: 3, // assumed: gt_verified and holders cost one /info call per candidate; only the top by reserve get it
  clonesMax: 20, // assumed: size cap of the clones list in the ticker response
} as const;

export const WALLET = {
  windowDays: 30, // SPEC 5.6 p.2: the 30-day limit
  postLookbackSec: 86_400, // SPEC 5.6 p.4: window starts 24 h before the post
  freeBoughtRatio: 1.05, // SPEC 5.6 p.2
  sellingNowSec: 900, // SPEC 5.6 p.4: a sale in the last 15 minutes
  topN: 5, // SPEC 5.6 p.1: top 5 by profit and by loss
  futureSkewMs: 60_000, // assumed: a postTs further in the future than this is a client error
} as const;

/** NYSE calendar (SPEC 5.8 p.3): static table, local New York time. */
export const NYSE = {
  tz: 'America/New_York', openMin: 9 * 60 + 30, closeMin: 16 * 60, earlyCloseMin: 13 * 60,
  holidays: [
    '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
    '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
  ],
  earlyClose: ['2026-11-27', '2026-12-24', '2027-11-26'],
} as const;
export const MULTI_BATCH = MULTI_MAX_ADDRESSES; // tokens/multi takes up to 50 addresses (spike S4)
export const WALLET_FREE_TRANSFERS_MAX = 10; // assumed: size cap of the free-transfers list in the response

/** ADR-0024 fields of the deep token answer (flow.ts). */
export const FLOW = { price1hMax: 60, priceWindowMs: 3_600_000, tradesMax: 20 } as const;

/** Ticker candidate notes (SPEC 5.4.2 list rows): a clone younger than this is "new"; a stored verdict counts as the candidate's level this long. */
export const TICKER_NOTE = { newCloneHours: 72, levelMaxAgeMs: 3_600_000 } as const;

/** RWA X-Ray verdict (rwa.verdict.ts): 100 minus these, for the asset's most liquid Solana token. Level bounds are LEVEL_DANGER_BELOW / LEVEL_CAUTION_BELOW. */
export const RWA_VERDICT = {
  premium: [{ atPct: 15, pts: 65 }, { atPct: 5, pts: 25 }], // |premium or discount to the aggregated price|, largest first
  noPoolPts: 40,
  reserve: [{ belowUsd: 5000, pts: 40 }, { belowUsd: 50_000, pts: 25 }], // top pool reserve, smallest first
  /** The 24 h change from the chart: the base point must be this old (ms), and not older than the max, else null. */
  change24h: { minAgeMs: 23 * 3_600_000, maxAgeMs: 25 * 3_600_000, targetMs: 24 * 3_600_000 },
} as const;
