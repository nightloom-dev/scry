// Every threshold of SPEC 7.3, the dedupe window and the escalation matrix of 7.4 live here, as data.
// Percentages are fractions (0.10 = 10%). Nothing else in the detector may hard-code a number from the spec.
import { SKR_MINT, USDC_MINT, WSOL_MINT } from '@scry/shared';

const MIN = 60_000;

export const THRESHOLDS = {
  /** S1 liquidity removal: both reserves fall by >= dropMin within windowMs. */
  s1: { windowMs: 2 * MIN, dropMin: 0.10, l3Drop: 0.30, insiderL3Drop: 0.15 },
  /** S2 reserve anomaly (CP pools): actual quote-reserve fall exceeds the price-implied fall by more than excessL2 (L3: excessL3). */
  s2: { windowMs: 5 * MIN, excessL2: 0.10, excessL3: 0.25 },
  /** S3 insider exit: sales of the insider set in windowMs. */
  s3: { windowMs: 5 * MIN, quoteReserveShare: 0.10, supplyShare: 0.02, insidersL3: 3, creatorSoldL3: 0.5, minInsiderSaleShare: 0.005, creatorWindowMs: 24 * 60 * MIN },
  /** S4 seller pressure (m5): sellers/buyers >= sellerBuyerRatio (and >= minSellers), sell volume >= volumeRatio x buy volume. */
  s4: { windowMs: 5 * MIN, minSellers: 3, sellerBuyerRatio: 3, volumeRatio: 2, priceDropL2: 0.15 },
  /** S5 crash impulse. */
  s5: { windowMs: 60_000, drop: 0.30 },
  /** S6 a top-N holder sold soldShare of the position. */
  s6: { windowMs: 5 * MIN, topN: 10, soldShare: 0.25 },
  /** S7 stablecoin depeg: |price - 1| > devL2 held for the whole windowMs -> L2; > devL3 -> L3. */
  s7: { windowMs: 5 * MIN, devL2: 0.01, devL3: 0.03, l3ConfirmSamples: 2 },
  /** S8 major assets and SKR: fall within windowMs. */
  s8: { windowMs: 60 * MIN, dropL1: 0.10, dropL2: 0.15, dropL3: 0.25 },
} as const;

/** S3 level 3 counts an insider only when that insider's own sales in the window reach this share of the quote reserve (dust protection). */
export const S3_MIN_INSIDER_SALE_SHARE = THRESHOLDS.s3.minInsiderSaleShare;
/** S3 creator rule: cumulative sales of the creator within this window, against the position of the insider-set snapshot. */
export const S3_CREATOR_WINDOW_MS = THRESHOLDS.s3.creatorWindowMs;
/** S7 level 3 needs this many consecutive samples beyond devL3. */
export const S7_L3_CONFIRM_SAMPLES = THRESHOLDS.s7.l3ConfirmSamples;

/** One active alarm per (watch, signal) within this window; the window slides with every emission. */
export const DEDUPE_MS = 10 * MIN;
/** SPEC 7.2: quote outflow in one slot at this share of the reserve triggers getTransaction. */
export const OUTFLOW_TRIGGER_SHARE = 0.005;
/** Tolerance for threshold comparisons on floats ("exactly 10%" must count as 10%). */
export const EPS = 1e-9;

/**
 * SPEC 7.4 + 16.1 "Combat executes at L2". Assumption A-4 (docs/spec/ASSUMPTIONS.md): no, auto-exit only at L3 in every mode;
 * Combat at L2 rings (a call) without auto-exit. true = the matrix cell stays `call_autoexit`.
 */
export const COMBAT_EXECUTES_AT_L2 = false;

export type Action = 'bubble' | 'silent' | 'headsup' | 'call' | 'call_autoexit';
export type Sens = 'quiet' | 'normal' | 'combat';
/** SPEC 7.4, rows = level. "Noticeable notification" (L1 Combat) is read as a heads-up notification. */
export const ESCALATION: Record<1 | 2 | 3, Record<Sens, Action>> = {
  1: { quiet: 'bubble', normal: 'silent', combat: 'headsup' },
  2: { quiet: 'silent', normal: 'headsup', combat: 'call_autoexit' },
  3: { quiet: 'call_autoexit', normal: 'call_autoexit', combat: 'call_autoexit' },
};
/** Strongest action a `pin` watch can get (never a call). */
export const PIN_MAX_ACTION: Action = 'headsup';
export const PIN_MAX_LEVEL = 2;

/** Asset classes (mainnet) that select the signal family. Everything else is a `pool` token (S1-S6). */
export const STABLE_MINTS: readonly string[] = [USDC_MINT, 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'];
export const MAJOR_MINTS: readonly string[] = [
  WSOL_MINT, SKR_MINT,
  '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', // wBTC (Portal)
  '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', // wETH (Portal)
];
/** SPEC 7.3 S8: the alarm text for SKR carries the unlock reminder. */
export const SKR_UNLOCK_HOURS = 48;

// --- runtime (worker) knobs ---
export const WATCH_REREAD_MS = 15_000;
export const POLL_MS = 30_000;
export const POLL_BATCH = 100;
export const INSIDER_SET_MS = 60 * MIN;
export const INSIDER = {
  holders: 20, traders: 50, lpTop: 5, minRealizedPnlUsd: 1_000,
  /** "large token_balance" (7.2 point 3): a trader holding at least this share of the supply. */
  bigBalanceShare: 0.01,
  /** top_holders labels that mark pools and exchanges (not insiders); the live label for a liquidity pool is "LP". */
  nonInsiderLabel: /\blp\b|pool|amm|exchange|binance|coinbase|okx|bybit|kraken|raydium|meteora|pump|vault|burn/i,
} as const;
export const CG_ATTRIBUTION_MS = 4_000;
export const RPC_CALL_MS = 3_000;
/** Lead decision: the detector waits this long for the keeper before it rings; a later `executed` becomes a follow-up push. */
export const AUTO_EXIT_RING_BUDGET_MS = 4_000;
export const WS_BACKOFF = { baseMs: 500, maxMs: 15_000 } as const;
export const WS_PING_MS = 30_000;
export const LEADER = { key: 'scry:worker:leader', ttlMs: 15_000, renewMs: 5_000, retryMs: 5_000 } as const;
