import type { I18n } from '@scry/shared';

// SPEC 5.7 thresholds. Config in one place; not env-tunable until someone needs it.
export const PRICE_CHECK = { warnBps: 100, blockBps: 500, warnImpactPct: 3, blockImpactPct: 10, blockPoolSharePct: 5 } as const;

export type CheckInput = {
  /** null: CoinGecko has no price for the token. */
  deviationBps: number | null;
  impactPct: number;
  /** Trade size as a share of the pool's quote reserve, percent. */
  poolSharePct: number;
  verdictLevel: 'CLEAN' | 'CAUTION' | 'DANGER' | null;
};

export function priceCheck(i: CheckInput): { check: 'OK' | 'WARN' | 'BLOCK'; reasons: I18n[] } {
  const reasons: I18n[] = [];
  let level = 0; // 0 OK, 1 WARN, 2 BLOCK
  const hit = (lvl: number, key: string, params: I18n['params']) => { level = Math.max(level, lvl); reasons.push({ key, params }); };
  const bps = i.deviationBps === null ? null : Math.round(i.deviationBps);
  if (bps === null) hit(1, 'check.no_reference', {}); // SPEC 5.7: no CoinGecko price = WARN only, never BLOCK
  else if (bps > PRICE_CHECK.blockBps) hit(2, 'check.deviation', { bps });
  else if (bps > PRICE_CHECK.warnBps) hit(1, 'check.deviation', { bps });
  const pct = Math.round(i.impactPct * 100) / 100;
  if (i.impactPct > PRICE_CHECK.blockImpactPct) hit(2, 'check.impact', { pct });
  else if (i.impactPct > PRICE_CHECK.warnImpactPct) hit(1, 'check.impact', { pct });
  if (i.poolSharePct > PRICE_CHECK.blockPoolSharePct) hit(2, 'check.pool_share', { pct: Math.round(i.poolSharePct * 100) / 100 });
  if (i.verdictLevel === 'DANGER') hit(1, 'check.verdict_danger', {}); // never BLOCK on the verdict: the user decides
  return { check: (['OK', 'WARN', 'BLOCK'] as const)[level]!, reasons };
}

/**
 * Arm floor, percent below spot, when the request leaves `floorPct` null (ADR-0008). The volatility formula of SPEC 6.5
 * needs CoinGecko candles; a devnet training pool has none, so this fixed value is used (assumption A-45).
 */
export const FLOOR_PCT_NO_CANDLES = 30;
