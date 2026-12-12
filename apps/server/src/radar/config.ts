// Crowd Radar knobs (SPEC 9.1, 9.2). Not in the route code.

/** An SGT mint is re-verified over RPC when its claim is older than this (SPEC 9.2). */
export const SGT_RECHECK_MS = 24 * 3600 * 1000;
/** Votes one SGT may cast per hour, across all tokens (SPEC 9.2 anti-abuse; the spec gives no number). */
export const VOTES_PER_SGT_HOUR = 30;
/**
 * Votes of a wallet in SGT_DEV_ALLOWLIST are stored under a synthetic SGT id with this prefix. A real
 * mint is base58 and cannot contain ':', so the prefix marks "dev" without a column and keeps those
 * rows out of every public count.
 */
export const DEV_SGT_PREFIX = 'dev:';
/** Window of the 24 h "checks" counter. */
export const CHECKS_LONG_MS = 24 * 3600 * 1000;
