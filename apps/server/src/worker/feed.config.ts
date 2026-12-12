// Worker knobs of the on-chain feed and the CoinGecko jobs (SPEC 7.2). Thresholds of the signals stay in detector/detector.config.ts.
const MIN = 60_000;

/** Both vault notifications of one slot are paired; a lone one is emitted after this delay (the other vault did not change). */
export const PAIR_DELAY_MS = 400;
/** Retry of a transient `resolve` failure (RPC timeout etc.), checked on every watch reread. */
export const RESOLVE_BACKOFF = { baseMs: 5_000, maxMs: 5 * MIN } as const;
/** A null answer of getTransaction (not indexed yet) is retried once after this delay. */
export const TX_RETRY_MS = 1_500;
/** Re-read of the vaults after a WebSocket reconnect: retries on failure. */
export const RESEED_BACKOFF = { baseMs: 1_000, maxMs: 30_000, attempts: 5 } as const;

/** CoinGecko attribution (P0) fires only for Guard pools and only on one of these anomalies. */
export const ATTRIBUTION_OUTFLOW_SHARE = 0.05;
/** Both reserves down by at least this share within ATTRIBUTION_BOTH_WINDOW_MS. */
export const ATTRIBUTION_BOTH_DROP = 0.05;
export const ATTRIBUTION_BOTH_WINDOW_MS = 2 * MIN;
export const ATTRIBUTION_MIN_INTERVAL_MS = 60_000;

/** Transaction signatures already ingested (either source): size cap and age. */
export const SEEN_MAX = 5_000;
export const SEEN_TTL_MS = 30 * MIN;

/** Governor refusals of the insider-set job are logged once per token per hour. */
export const REFUSED_LOG_MS = 60 * MIN;
/** The SOL price is polled together with the tokens when there is room, else on its own at this interval. */
export const SOL_PRICE_MS = 5 * MIN;
