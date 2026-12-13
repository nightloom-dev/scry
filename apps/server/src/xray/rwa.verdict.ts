// RWA X-Ray verdict (ADR-0024) and 24 h change. SCRY's own assessment of the asset's most liquid Solana token; never green on missing data.
import type { XrayRwaResponse } from '@scry/shared';
import { LEVEL_CAUTION_BELOW, LEVEL_DANGER_BELOW, RWA_VERDICT as V } from './rules.config.js';

type Assessment = NonNullable<XrayRwaResponse['verdict']>;
/** `noPool`: the market answer named the token and had no pool for it (a known zero, not a failed read). */
export type RwaLeg = { premiumPct: number | null; reserveUsd: number | null; noPool: boolean };

/** Most liquid token by top pool reserve; tokens with an unknown reserve come last, first in the list wins ties. */
export const mostLiquid = <T extends { reserveUsd: number | null }>(xs: T[]): T | undefined =>
  xs.reduce<T | undefined>((best, x) => (!best || (x.reserveUsd ?? -1) > (best.reserveUsd ?? -1) ? x : best), undefined);

export function rwaVerdict(t: RwaLeg | undefined): Assessment | null {
  if (!t) return null;
  const prem = t.premiumPct === null ? undefined : V.premium.find((p) => Math.abs(t.premiumPct!) >= p.atPct);
  const reserve = t.noPool ? { pts: V.noPoolPts } : t.reserveUsd === null ? undefined : V.reserve.find((r) => t.reserveUsd! < r.belowUsd);
  const score = Math.max(0, 100 - (prem?.pts ?? 0) - (reserve?.pts ?? 0));
  const headline: Assessment['headline'] = prem && (!reserve || prem.pts >= reserve.pts) ? { key: 'headline.rwa_premium', params: { pct: t.premiumPct! } }
    : reserve ? (t.noPool ? { key: 'headline.rwa_no_pool', params: {} } : { key: 'headline.rwa_thin_liquidity', params: { usd: Math.round(t.reserveUsd!) } })
    : { key: 'headline.rwa_clean', params: {} };
  const level = score < LEVEL_DANGER_BELOW ? 'DANGER' : score < LEVEL_CAUTION_BELOW ? 'CAUTION' : 'CLEAN';
  // green only when both inputs are known (premium computed; pool question answered: a reserve or a known "no pool"): a missing input could hold the penalty
  if (level === 'CLEAN' && (t.premiumPct === null || (t.reserveUsd === null && !t.noPool))) return null;
  return { level, score, headline, computedBy: 'SCRY' };
}

/** 24 h change from chart points [ms, price]: newest point against the point nearest to 24 h before it, which must be 23-25 h old. */
export function change24hFromChart(pts: Array<[number, number]>): number | null {
  const last = pts.reduce<[number, number] | undefined>((b, p) => (!b || p[0] > b[0] ? p : b), undefined);
  if (!last) return null;
  const C = V.change24h;
  const base = pts.filter((p) => last[0] - p[0] >= C.minAgeMs && last[0] - p[0] <= C.maxAgeMs).reduce<[number, number] | undefined>(
    (b, p) => (!b || Math.abs(last[0] - p[0] - C.targetMs) < Math.abs(last[0] - b[0] - C.targetMs) ? p : b), undefined);
  return base && base[1] > 0 ? Math.round(((last[1] - base[1]) / base[1]) * 10_000) / 100 : null;
}
