// Thresholds, penalties and budgets of the X-Ray rules live here, not in rule code (SPEC 5.5.3).
export const RULES_VERSION = 'r0-fast';
export const LEVEL_DANGER_BELOW = 40;
export const LEVEL_CAUTION_BELOW = 70;
export const PENALTY = { R01: 25, critical: 65 } as const; // one critical rule alone lands below LEVEL_DANGER_BELOW
export const FAST_PATH_BUDGET_MS = 2000; // SPEC 5.5.1: a source slower than this counts as failed
/** Real CoinGecko DEX ids; override with env CG_DEX_IDS (SPEC 5.3 DEX row). Any other id maps to `other`. */
export const DEFAULT_DEX_IDS = { pumpswap: 'pumpswap', damm_v2: 'meteora-damm-v2' } as const;
export type DexIds = { pumpswap?: string; damm_v2?: string };
