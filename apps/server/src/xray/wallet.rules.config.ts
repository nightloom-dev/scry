// Thresholds and texts of the wallet verdict and of the ADR-0024 fields (assumed values; calibrate on real wallets).
/** Native SOL as the balances API sends it: the system program address (`token_type: native`). */
export const NATIVE_SOL = '11111111111111111111111111111111';
/** Tokens that are the money side of a swap, not a position: wSOL, USDC, USDT. */
export const QUOTE_MINTS: ReadonlySet<string> = new Set([
  'So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  NATIVE_SOL,
]);
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

export const WV = {
  scoreStart: 100,
  rugPts: 65, // transfers with creators of tokens SCRY flagged as a rug
  dumpPts: 40, // bought before the post and sold at least dumpSoldPct of it after, or selling now
  deployerPts: 25, // first SOL came from a token creator
  freePts: 10, // the asked token was received for free
  dumpSoldPct: 50,
  rugIncidentLevel: '3', // `incidents.level` (text) of a rug
  recentTrades: 10,
  seriesMax: 60,
  sharedMax: 10,
  /** A sell may exceed the tracked holding by this relative amount (rounding of token amounts) before the cost basis counts as unknown. */
  sellTolerance: 1e-4,
} as const;

/** `headline.<suffix>` keys of the wallet verdict (params in the comment); the mobile app holds the texts. */
export const WALLET_HEADLINE = {
  rugLinks: 'headline.wallet_rug_links', // { n }
  shillerDumps: 'headline.wallet_shiller_dumps', // { pct }
  fundedByDeployer: 'headline.wallet_funded_by_deployer', // {}
  freeTokens: 'headline.wallet_free_tokens', // {}
  shillerClean: 'headline.wallet_shiller_clean', // {}
  traderClean: 'headline.wallet_trader_clean', // {}
  unknown: 'headline.wallet_unknown', // {}
} as const;
