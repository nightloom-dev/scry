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
/**
 * LIKE pattern of a synthetic (not real SGT) key: any key with ':' in it (unweighted votes, old `dev:` rows).
 * The one rule for "real SGT"; every public count and ranking uses `not like` with it.
 */
export const SYNTHETIC_SGT_KEY_LIKE = '%:%';
/** Window of the 24 h "checks" counter. */
export const CHECKS_LONG_MS = 24 * 3600 * 1000;
