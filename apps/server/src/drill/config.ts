// Rug Drill knobs (SPEC 8.2 to 8.4), as data. Nothing else in drill/ hard-codes these numbers.
const MIN = 60_000;

/** Pack time runs this many times faster than drill time. */
export const DRILL_SPEED = 20;
/** Drill second 12 is the moment of the pack's main liquidity removal (the history before it runs at DRILL_SPEED; later time is real time). */
export const DRILL_PULL_AT_MS = 12_000;
/** The share actually pulled never exceeds this: a 100% drain leaves nothing for the exit swap to sell into. The pack's real share is what the app is told. */
export const DRILL_MAX_PULL_PCT = 80;

export const DRILL_SETUP_WAIT_MS = 45_000;
export const DRILL_SETUP_POLL_MS = 500;
/** No confirmed execution this long after the start: the drill has failed. */
export const DRILL_FAIL_AFTER_MS = 3 * MIN;
/** Saved estimate: the price this much pack time after the trigger. */
export const DRILL_SAVED_HORIZON_MS = 5 * MIN;

export const DRILL_LIMITS = { gapMs: 10 * MIN, perDay: 5, dayMs: 24 * 60 * MIN } as const;
/** A row that failed after the chain was called counts toward the daily cap but only imposes this short gap. */
export const DRILL_FAILED_GAP_MS = 60_000;
/** A requested row older than this has no caller waiting any more. */
export const DRILL_REQUEST_MAX_AGE_MS = DRILL_SETUP_WAIT_MS;
/**
 * Every chain call of the worker job runs under one of these limits; a timeout counts as a failure of that call. The limits are also what keeps
 * the "drill is up" marker honest: no call can hold a phase for ever while the marker stays fresh.
 */
export const DRILL_CHAIN_LIMIT_MS = { reserve: 5_000, setup: 40_000, pull: 15_000, cleanup: 60_000 } as const;
export const DRILL_CLEANUP_AFTER_MS = 24 * 60 * MIN;
export const DRILL_CLEANUP_ATTEMPTS = 3;

/** Worker side. */
export const DRILL_UP_KEY = 'scry:drill:up';
export const DRILL_UP_TTL_MS = 15_000;
export const DRILL_JOB_MS = 1_000;
export const DRILL_BATCH = 3;
export const DRILL_PULL_BATCH = 20;
export const DRILL_PULL_RETRIES = 2; // attempts in total: one try and one retry
/** Devnet SOL one setup takes: 5 SOL of liquidity, the 0.05 SOL drip, fees and rent. */
export const DRILL_SETUP_NEED_LAMPORTS = 5_300_000_000n;
export const DRILL_RESERVE_WARN_LAMPORTS = 50_000_000_000n;
export const DRILL_RESERVE_WARN_EVERY_MS = 10 * MIN;
export const DRILL_RESERVE_CHECK_MS = MIN;
