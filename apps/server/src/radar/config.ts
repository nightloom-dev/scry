// Crowd Radar knobs (SPEC 9.1, 9.2). Not in the route code.

/** An SGT mint is re-verified over RPC when its claim is older than this (SPEC 9.2). */
export const SGT_RECHECK_MS = 24 * 3600 * 1000;
/** Votes one SGT (or one wallet without SGT) may cast per hour, across all tokens (SPEC 9.2 anti-abuse; the spec gives no number). */
export const VOTES_PER_SGT_HOUR = 30;
/**
 * A vote without an SGT is stored under the key UNWEIGHTED_PREFIX + wallet (ADR-0019). A real mint is
 * base58 and cannot contain ':', so the key cannot collide with one and is excluded from every public count.
 */
export const UNWEIGHTED_PREFIX = 'unweighted:';
/** Old development rows were stored under `dev:<wallet>` (SGT_DEV_ALLOWLIST, before ADR-0019); like UNWEIGHTED_PREFIX it is a synthetic key. */
export const DEV_KEY_PREFIX = 'dev:';
/**
 * LIKE pattern of a synthetic (not real SGT) key: any key with ':' in it (unweighted votes, `DEV_KEY_PREFIX` rows).
 * The one rule for "real SGT"; every public count and ranking uses `not like` with it.
 */
export const SYNTHETIC_SGT_KEY_LIKE = '%:%';
/** Window of the 24 h "checks" counter. */
export const CHECKS_LONG_MS = 24 * 3600 * 1000;

// Flag confirmation (SPEC 9.4)
/** The confirmation job runs this often (the worker calls `confirmFlags` on this interval). */
export const CONFIRM_INTERVAL_MS = 15 * 60 * 1000;
/** A danger vote can be confirmed by a drop within this time after the vote. */
export const CONFIRM_WINDOW_MS = 24 * 3600 * 1000;
/** Liquidity lost since the vote, in percent, that confirms a flag; the part the price move explains is not counted (see `liquidityPulled`). */
export const CONFIRM_LIQUIDITY_LOSS_PCT = 30;
/** Price fall since the vote, in percent, that confirms a flag. */
export const CONFIRM_PRICE_FALL_PCT = 70;
/** Distinct tokens looked at per pass, newest flag first (4 calls of MULTI_BATCH); every open flag of a fetched token is evaluated. */
export const CONFIRM_MAX_MINTS = 120;
/** Addresses per `tokens/multi` call (CoinGecko limit). */
export const MULTI_BATCH = 30;

// Crowd Radar in the X-Ray verdict (SPEC 5.5.3 R19)
/** R19: at least this many votes of real SGTs ... */
export const R19_MIN_VOTES = 10;
/** ... of which at least this share is `danger` ... */
export const R19_DANGER_SHARE = 0.7;
/** ... costs this many points (warn). */
export const R19_PTS = 10;
